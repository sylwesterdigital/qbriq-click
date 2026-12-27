"""qbriq.click • HTTP endpoints. Run with run.sh or the production service."""

from collections import defaultdict, deque
import errno
import hmac
import json
import math
import os
from pathlib import Path
import re
import shutil
import sqlite3
import tempfile
import threading
import time

from flask import Flask, request, session, g, send_file, send_from_directory, Response
from werkzeug.exceptions import HTTPException
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.middleware.proxy_fix import ProxyFix
import media
import storyboard
import dreamshaper
import artwork as artwork_repository
import website_artwork
import provider_checks
from cryptography.fernet import InvalidToken
from model import (
    Store,
    BASE,
    VERSION,
    ACTIVE,
    Problem,
    check,
    uid,
    normalize,
    quote,
    record,
    mapping,
    media_add,
    copy_project_records,
    dumps,
    number,
)


def data():
    x = request.get_json(silent=True)
    check(isinstance(x, dict), "Expected a JSON object.")
    return x


def title(text):
    check(isinstance(text, str) and 0 < len(text.strip()) <= 90, "Enter a name up to 90 characters.")
    return text.strip()


def create_app(root=None, public=None):
    public = (os.getenv("QBRIQ_PUBLIC") == "1") if public is None else public
    store = Store(root or os.getenv("QBRIQ_DATA", BASE.parent / ".qbriq/data"), public=public)
    app = Flask(__name__)
    app.store = store
    app.config.update(
        SECRET_KEY=store.cookie,
        SESSION_COOKIE_SECURE=public,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_HTTPONLY=True,
        MAX_CONTENT_LENGTH=251 * 1024**2,
        PERMANENT_SESSION_LIFETIME=86400 * 14,
        TRUSTED_HOSTS=["qbriq.click"] if public else ["localhost", "127.0.0.1", "[::1]"],
    )
    if public:
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)
    uploads = {}
    upload_lock = threading.Lock()
    busy = threading.BoundedSemaphore(2)
    diagnostic_busy = threading.BoundedSemaphore(2)
    artwork_busy = threading.BoundedSemaphore(2)
    preview_busy = threading.BoundedSemaphore(2)
    limits = defaultdict(deque)
    mutex = threading.Lock()

    def rate(name, maximum, window):
        with mutex:
            now = time.monotonic()
            key = (name, request.remote_addr)
            queue = limits[key]
            while queue and now - queue[0] > window:
                queue.popleft()
            check(len(queue) < maximum, "Please wait before trying again.", 429)
            queue.append(now)
            if len(limits) > 5000:
                for k in list(limits):
                    if now - limits[k][-1] > 3600:
                        del limits[k]

    def user(db):
        u = db.execute("SELECT * FROM users WHERE id=?", (session.get("user"),)).fetchone()
        if not u and not public and "signed_out" not in session:
            check(request.remote_addr in ("127.0.0.1", "::1"), "Local access only.", 403)
            u = db.execute("SELECT * FROM users WHERE login='local'").fetchone()
            if not u:
                ident = uid()
                db.execute(
                    "INSERT OR IGNORE INTO users VALUES(?,?,NULL,NULL,?)",
                    (ident, "local", time.time()),
                )
                u = db.execute("SELECT * FROM users WHERE login='local'").fetchone()
                if u["id"] == ident:
                    store.new_project(db, u["id"], "Red Signal", True)
            session["user"] = u["id"]
        return u

    @app.before_request
    def authorize():
        if request.method not in ("HEAD", "GET", "OPTIONS"):
            check(
                request.headers.get("X-Qbriq") == "studio"
                and request.headers.get("Sec-Fetch-Site", "same-origin") in ("same-origin", "none"),
                "Refresh the studio and try again.",
                403,
            )
            origin = request.headers.get("Origin")
            check(
                not origin or hmac.compare_digest(origin, request.host_url.rstrip("/")),
                "Origin rejected.",
                403,
            )
        if request.endpoint in ("index", "health", "static", "auth", "logout", "artwork", None):
            return
        with store.db() as db:
            g.user = user(db)
        if request.endpoint != "me":
            check(g.user is not None, "Sign in to your workspace.", 401)

    @app.after_request
    def policy(r):
        r.headers["X-Content-Type-Options"] = "nosniff"
        r.headers["Referrer-Policy"] = "no-referrer"
        r.headers["Content-Security-Policy"] = (
            "default-src 'self'; img-src 'self' data: blob: https://upload.wikimedia.org https://www.artic.edu https://api.artic.edu https://images.metmuseum.org https://cdn.loc.gov https://tile.loc.gov https://images.nypl.org https://iiif.nypl.org https://live.staticflickr.com https://ids.si.edu https://api.openverse.org https://openaccess-cdn.clevelandart.org https://iiif.wellcomecollection.org; media-src 'self' blob:; "
            "connect-src 'self' "+" ".join("https://"+h for h in sorted(artwork_repository.HOSTS | artwork_repository.API_HOSTS))+"; "
            "style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        r.headers["Permissions-Policy"] = "camera=(self), microphone=(self), display-capture=(self)"
        r.headers["Cache-Control"] = (
            "no-cache" if request.endpoint == "static" else "private, no-store"
        )
        return r

    @app.errorhandler(Problem)
    def invalid(e):
        if e.status >= 500:
            app.logger.warning("Studio %s %s · HTTP %s · %s", request.method, request.endpoint, e.status, str(e))
        return {"error": str(e)}, e.status

    @app.errorhandler(sqlite3.OperationalError)
    def database_error(e):
        if getattr(e,"sqlite_errorcode",0) in (getattr(sqlite3,"SQLITE_BUSY",5),getattr(sqlite3,"SQLITE_LOCKED",6)) or "database is locked" in str(e).lower():
            app.logger.warning("Studio %s %s · database busy",request.method,request.endpoint)
            return {"error":"Workspace database is busy. Wait briefly and retry; no new job was confirmed."},503
        app.logger.error("Database operation failed: %s",getattr(e,"sqlite_errorname",type(e).__name__))
        return {"error":"Workspace database operation failed. Check the Studio log."},500

    @app.errorhandler(HTTPException)
    def http(e):
        return {"error": e.description}, e.code

    @app.errorhandler(OSError)
    def disk_error(e):
        if e.errno in (errno.ENOSPC, errno.EDQUOT):
            return {"error": "Physical disk or filesystem quota exhausted while saving media. Free disk space and retry."}, 507
        app.logger.error("Filesystem operation failed: %s", type(e).__name__)
        return {"error": "A filesystem operation failed. Check the Studio logs."}, 500

    @app.errorhandler(media.MediaError)
    def media_error(e):
        return {"error": str(e)}, 422

    # One trusted, local sprite. Rebuilding an indicator never revalidates an external SVG.
    static = BASE / "static"
    page = (
        (static / "index.html")
        .read_text(encoding="utf-8")
        .replace("__QBRIQ_VERSION__", VERSION)
        .replace("<!-- icon-sprite -->", (static / "icons.svg").read_text(encoding="utf-8"))
    )

    @app.get("/")
    def index():
        return page, 200, {"Cache-Control": "no-store"}

    @app.get("/sample.jpg")
    def artwork():
        return send_from_directory(BASE / "demo", "0.jpg")

    @app.get("/api/health")
    def health():
        with store.db() as db:
            db.execute("SELECT count(*) FROM users").fetchone()
        beat = store.root / "worker.beat"
        active = beat.exists() and time.time() - beat.stat().st_mtime < 30
        return {"ok": True, "worker": active, "version": VERSION, "project": "qbriq-click"}

    @app.get("/api/about")
    def about():
        return {"version": VERSION, "about": (BASE / "ABOUT.md").read_text(encoding="utf-8"),
                "changelog": (BASE / "CHANGELOG.md").read_text(encoding="utf-8")}

    @app.get("/api/procedural-capabilities")
    def procedural_capabilities():
        check(g.user is not None, "Sign in required.", 401)
        import metal_fx
        return {"metal": not public and metal_fx.available()}

    @app.get("/api/me")
    def me():
        if g.user is None:
            return {"user": None, "local": not public, "version": VERSION}
        with store.db() as db:
            storage = store.storage(db, g.user["id"])
            openai_key = bool(store.provider_key(db, g.user["id"], "openai"))
            xai_key = bool(store.provider_key(db, g.user["id"], "xai"))
        return {
            "user": g.user["login"],
            "local": not public,
            "hasKey": bool(g.user["token"]),
            "hasXaiKey": xai_key,
            "hasOpenaiKey": openai_key,
            "localImage": dreamshaper.status(public),
            "videoAcceleration": media.video_accel.status(),
            **storage,
            "version": VERSION,
        }

    @app.post("/api/auth/<action>")
    def auth(action):
        rate("auth", 25, 300)
        if action == "local" and not public:
            session.clear()
            return {"ok": True}
        obj = data()
        login = str(obj.get("login", "")).lower().strip()
        password = obj.get("password")
        check(
            re.fullmatch(r"[a-z0-9][a-z0-9_.-]{2,31}", login) and login != "local",
            "Use 3–32 letters, digits, dots, hyphens or underscores.",
        )
        check(
            isinstance(password, str) and 10 <= len(password) <= 256,
            "Use at least 10 characters for the password.",
        )
        if action == "register":
            rate("signup", 8, 3600)
            secret = generate_password_hash(password)
            ident = uid()
            with store.db(True) as db:
                try:
                    db.execute(
                        "INSERT INTO users VALUES(?,?,?,NULL,?)", (ident, login, secret, time.time())
                    )
                except sqlite3.IntegrityError:
                    raise Problem("That name is already taken.", 409)
                store.new_project(db, ident, "Red Signal", True)
        else:
            check(action == "login", "Invalid action.")
            with store.db() as db:
                row = db.execute("SELECT * FROM users WHERE login=?", (login,)).fetchone()
            check(
                row and row["password"] and check_password_hash(row["password"], password),
                "Check your username and password.",
                401,
            )
            ident = row["id"]
        session.clear()
        session["user"] = ident
        session.permanent = True
        return {"ok": True}

    @app.post("/api/logout")
    def logout():
        session.clear()
        session["signed_out"] = True
        return {"ok": True}

    @app.put("/api/key")
    def key():
        token = data().get("token")
        check(
            isinstance(token, str) and (token == "" or re.fullmatch(r"[!-~]{8,4096}", token)),
            "Enter your Meta API key without spaces.",
        )
        with store.db(True) as db:
            check(
                not db.execute(
                    f"""SELECT 1 FROM jobs j JOIN projects p ON j.project=p.id
                  WHERE p.owner=? AND j.kind='muse' AND j.status IN {ACTIVE}""",
                    (g.user["id"],),
                ).fetchone(),
                "Wait until your active Muse job finishes.",
                409,
            )
            db.execute(
                "UPDATE users SET token=? WHERE id=?",
                (store.vault.encrypt(token.encode()) if token else None, g.user["id"]),
            )
        return {"hasKey": bool(token)}

    @app.put("/api/xai-key")
    def xai_key():
        token=data().get("token")
        check(isinstance(token,str) and (not token or re.fullmatch(r"[!-~]{8,4096}",token)),
              "Enter your xAI API key without spaces.")
        with store.db(True) as db:
            check(not db.execute(f"""SELECT 1 FROM jobs j JOIN projects p ON j.project=p.id
                   WHERE p.owner=? AND j.kind='storyboard' AND j.status IN {ACTIVE}
                   AND json_extract(j.state,'$.storyboard.model') LIKE 'grok-%'""",(g.user["id"],)).fetchone(),
                  "Wait for the active xAI storyboard to finish.",409)
            if token:
                db.execute("INSERT OR REPLACE INTO provider_keys(owner,provider,token) VALUES(?,?,?)",
                           (g.user["id"],"xai",store.vault.encrypt(token.encode())))
            else:
                db.execute("DELETE FROM provider_keys WHERE owner=? AND provider=?", (g.user["id"],"xai"))
        return {"hasXaiKey":bool(token)}

    @app.put("/api/openai-key")
    def openai_key():
        obj=data()
        token=obj.get("token")
        check(isinstance(token,str),"Enter your OpenAI project API key.")
        token=token.strip()
        check(not token or re.fullmatch(r"[!-~]{8,4096}",token),
              "Enter your OpenAI API key without spaces or a Bearer prefix.")
        check(not token.startswith("sk-admin-"),"Use a project API key for image generation, not an organization Admin key.")
        validation=None
        if token and obj.get("validate") is True:
            rate("key-diagnostics",12,60)
            check(diagnostic_busy.acquire(blocking=False),"Connection tests are busy. Try again shortly.",429)
            try:
                validation=provider_checks.test("openai",token)
            finally:
                diagnostic_busy.release()
            # Preserve the previously saved credential if OpenAI rejected authentication.
            check(not any(c.get("http")==401 for c in validation["checks"]),
                  validation["message"]+" Previous saved key was not replaced.",400)
        with store.db(True) as db:
            check(not db.execute(f"""SELECT 1 FROM jobs j JOIN projects p ON j.project=p.id
                   WHERE p.owner=? AND j.kind='storyboard' AND j.status IN {ACTIVE}
                   AND json_extract(j.state,'$.storyboard.model') LIKE 'gpt-image-%'""",(g.user["id"],)).fetchone(),
                  "Wait for the active OpenAI storyboard to finish.",409)
            if token:
                db.execute("INSERT OR REPLACE INTO provider_keys(owner,provider,token) VALUES(?,?,?)",
                           (g.user["id"],"openai",store.vault.encrypt(token.encode())))
            else:
                db.execute("DELETE FROM provider_keys WHERE owner=? AND provider=?", (g.user["id"],"openai"))
        return {"hasOpenaiKey":bool(token),"validation":validation}

    def diagnostic_key(provider, obj):
        supplied = obj.get("token", "")
        check(isinstance(supplied, str) and (not supplied or re.fullmatch(r"[!-~]{8,4096}", supplied)),
              "Enter an API key without spaces.")
        if supplied:
            return supplied, "entered"
        with store.db() as db:
            if provider == "meta":
                row = db.execute("SELECT token FROM users WHERE id=?", (g.user["id"],)).fetchone()
                encrypted = row[0] if row else None
            else:
                encrypted = store.provider_key(db, g.user["id"], provider)
        check(encrypted, "Enter a key or save one in Workspace first.")
        try:
            return store.vault.decrypt(encrypted).decode(), "saved"
        except (InvalidToken, UnicodeError):
            raise Problem("Saved key cannot be decrypted. Replace it in Workspace.")

    @app.post("/api/keys/<provider>/test")
    def test_provider_key(provider):
        check(provider in ("meta", "xai", "openai"), "Unsupported provider.", 404)
        rate("key-diagnostics", 12, 60)
        token, source = diagnostic_key(provider, data())
        check(diagnostic_busy.acquire(blocking=False), "Connection tests are busy. Try again shortly.", 429)
        try:
            return dict(provider_checks.test(provider, token), source=source)
        finally:
            diagnostic_busy.release()

    @app.post("/api/keys/openai/usage")
    def openai_usage():
        rate("key-diagnostics", 12, 60)
        admin = data().get("managementKey")
        check(isinstance(admin, str) and re.fullmatch(r"[!-~]{8,4096}", admin), "Enter an OpenAI organization Admin API key.")
        check(diagnostic_busy.acquire(blocking=False), "Connection tests are busy. Try again shortly.", 429)
        try:
            return dict(provider_checks.openai_usage(admin), source="entered")
        finally:
            diagnostic_busy.release()

    @app.post("/api/keys/openai/generation-test")
    def openai_generation_test():
        rate("key-diagnostics",12,60)
        obj=data()
        model_id=obj.get("model")
        check(model_id in storyboard.openai_images.MODELS,"Choose a supported OpenAI image model.")
        token,source=diagnostic_key("openai",obj)
        check(diagnostic_busy.acquire(blocking=False),"Connection tests are busy. Try again shortly.",429)
        try:
            return dict(provider_checks.openai_generation_access(token,model_id),source=source)
        finally:
            diagnostic_busy.release()

    @app.post("/api/keys/xai/generation-test")
    def xai_generation_test():
        rate("key-diagnostics", 12, 60)
        obj = data()
        model_id = obj.get("model")
        check(model_id in storyboard.xai.MODELS, "Choose a supported xAI generation model.")
        token, source = diagnostic_key("xai", obj)
        check(diagnostic_busy.acquire(blocking=False), "Connection tests are busy. Try again shortly.", 429)
        try:
            return dict(provider_checks.generation_access(token, model_id), source=source)
        finally:
            diagnostic_busy.release()

    @app.post("/api/keys/xai/balance")
    def xai_balance():
        rate("key-diagnostics", 12, 60)
        obj = data()
        management = obj.get("managementKey")
        check(isinstance(management, str) and re.fullmatch(r"[!-~]{8,4096}", management),
              "Enter a separate xAI Management API key without spaces.")
        token, source = diagnostic_key("xai", obj)
        check(token != management, "Use a separate Management API key, not the inference key.")
        check(diagnostic_busy.acquire(blocking=False), "Connection tests are busy. Try again shortly.", 429)
        try:
            return dict(provider_checks.balance(token, management), source=source)
        finally:
            diagnostic_busy.release()

    def project(db, pid):
        row = db.execute(
            "SELECT * FROM projects WHERE id=? AND owner=?", (pid, g.user["id"])
        ).fetchone()
        check(row, "Project unavailable.", 404)
        return row

    @app.get("/api/projects")
    def projects():
        with store.db() as db:
            rows = db.execute(
                """SELECT id,name,updated,coalesce(json_extract(state,'$.shots[0].id'),
                (SELECT m.id FROM media m WHERE m.project=projects.id AND json_extract(m.info,'$.kind')!='audio'
                 ORDER BY m.created DESC LIMIT 1)) AS cover, json_array_length(state,'$.shots') AS count
                FROM projects WHERE owner=? ORDER BY updated DESC""",
                (g.user["id"],),
            ).fetchall()
        return {"items": [dict(row) for row in rows]}

    def check_project_limit(db):
        check(
            db.execute("SELECT count(*) FROM projects WHERE owner=?", (g.user["id"],)).fetchone()[0]
            < 150,
            "Project limit reached. Remove a project first.",
        )

    @app.post("/api/projects")
    def create():
        rate("create", 60, 600)
        obj = data()
        with store.db(True) as db:
            check_project_limit(db)
            pid = store.new_project(db, g.user["id"], title(obj.get("name")), obj.get("demo") is True)
        return {"id": pid}, 201

    @app.get("/api/projects/<pid>/clone")
    def clone_details(pid):
        with store.db() as db:
            row = project(db, pid)
            check_project_limit(db)
            names = {
                r[0].casefold()
                for r in db.execute("SELECT name FROM projects WHERE owner=?", (g.user["id"],))
            }
            base = re.sub(r" \(copy(?: [0-9]+)?\)$", "", row["name"], flags=re.I) or row["name"]
            n = 1
            while True:
                suffix = " (copy)" if n == 1 else f" (copy {n})"
                suggested = base[:90 - len(suffix)].rstrip() + suffix
                if suggested.casefold() not in names:
                    break
                n += 1
            count, size = db.execute(
                "SELECT count(*),coalesce(sum(json_extract(info,'$.size')),0) FROM media WHERE project=?",
                (pid,),
            ).fetchone()
            running = db.execute(
                f"SELECT 1 FROM jobs WHERE project=? AND status IN {ACTIVE}", (pid,)
            ).fetchone()
            return dict(
                name=row["name"], suggested=suggested, revision=row["revision"],
                count=count, size=size, available=max(0, store.limit - store.used(db, row["owner"])),
                running=bool(running),
            )

    @app.post("/api/projects/<pid>/clone")
    def clone_project(pid):
        rate("create", 60, 600)
        obj = data()
        name = title(obj.get("name"))

        def checked_source(db):
            row = project(db, pid)
            check(
                type(obj.get("revision")) is int and row["revision"] == obj["revision"],
                "The project changed. Reopen it before duplicating.",
                409,
            )
            check_project_limit(db)
            check(not db.execute(f"SELECT 1 FROM jobs WHERE project=? AND kind='burst' AND status IN {ACTIVE}",(pid,)).fetchone(),
                  "Wait for the growing burst video to finish before duplicating.",409)
            return row

        def check_space(db, size):
            store.require_space(db, g.user["id"], size)

        with store.db() as db:
            checked_source(db)
            assets = storyboard.restore_image_generations(db, pid, mapping(db, pid))
            size = sum(a["size"] for a in assets.values())
            check_space(db, size)
        check(busy.acquire(blocking=False), "Media processing is busy. Please retry shortly.", 429)
        try:
            store.require_disk(size)
            with store.copy_media(assets) as ids:
                # Recheck ownership, revision and budget after the potentially long file copy.
                with store.db(True) as db:
                    source = checked_source(db)
                    check_space(db, size)
                    new_id = copy_project_records(db, source, name, assets, ids)
        except OSError as exc:
            if exc.errno in (errno.ENOSPC, errno.EDQUOT):
                raise Problem("Physical disk or filesystem quota exhausted. The copy was cancelled.", 507) from exc
            raise Problem("Could not copy project media. The copy was cancelled.", 503) from exc
        finally:
            busy.release()
        return {"id": new_id}, 201

    def jobs(db, pid):
        items = [dict(row) for row in db.execute(
            """SELECT id,kind,status,output,message,price,created,updated,remote,
            json_extract(state,'$.prompt') AS prompt, json_extract(state,'$.storyboard.model') AS model,
            CASE WHEN kind='caption' THEN COALESCE(json_extract(state,'$.storyboardTask.engine'),'meta') END AS engine,
            CASE WHEN kind='caption' THEN COALESCE(json_extract(state,'$.storyboardResult.parts'),0) END AS captionParts,
            CASE WHEN kind='caption' THEN json_array_length(state,'$.storyboardResult.captions') END AS captionCount,
            CASE WHEN kind='caption' THEN json_extract(state,'$.storyboardResult.totalParts') END AS captionTotal,
            cancel_requested, json_extract(state,'$.burstResult.generated') AS burstGenerated,
            json_extract(state,'$.burstResult.published') AS burstPublished,
            json_extract(state,'$.burstTask.count') AS burstCount
            FROM jobs WHERE project=? ORDER BY created DESC LIMIT 100""",
            (pid,))]
        for item in items:
            if item["kind"] == "export" and item["status"] == "failed":
                item["retained"] = store.retained_size(item["id"])
        return items

    @app.get("/api/projects/<pid>")
    def detail(pid):
        with store.db() as db:
            row = project(db, pid)
            return dict(
                id=pid,
                name=row["name"],
                revision=row["revision"],
                state=json.loads(row["state"]),
                assets=list(storyboard.restore_image_generations(db, pid, mapping(db, pid)).values()),
                jobs=jobs(db, pid),
            )

    @app.put("/api/projects/<pid>")
    def save(pid):
        obj = data()
        with store.db(True) as db:
            row = project(db, pid)
            check(
                row["revision"] == obj.get("revision"),
                "Project changed in another tab. Reload before editing.",
                409,
            )
            state = normalize(obj.get("state"), mapping(db, pid))
            name = title(obj.get("name", row["name"]))
            rev = row["revision"] + 1
            db.execute(
                "UPDATE projects SET state=?,revision=?,name=? WHERE id=?",
                (dumps(state), rev, name, pid),
            )
            record(db, pid, title(obj.get("action", "Saved changes")), state)
        return {"revision": rev}

    @app.delete("/api/projects/<pid>")
    def delete(pid):
        with store.db(True) as db:
            row = project(db, pid)
            check(data().get("name") == row["name"], "Confirm the project name.")
            check(
                not db.execute(
                    f"SELECT 1 FROM jobs WHERE project=? AND status IN {ACTIVE}", (pid,)
                ).fetchone(),
                "Wait for active jobs to finish first.",
            )
            files = mapping(db, pid).values()
            bursts = [r[0] for r in db.execute("SELECT id FROM jobs WHERE project=? AND kind='burst'", (pid,))]
            exports = [r[0] for r in db.execute("SELECT id FROM jobs WHERE project=? AND kind='export'", (pid,))]
            db.execute("DELETE FROM projects WHERE id=?", (pid,))
        for item in files:
            (store.files / item["file"]).unlink(missing_ok=True)
            (store.files / (item["id"] + ".thumb.jpg")).unlink(missing_ok=True)
        for ident in exports:
            store.finished_export(ident).unlink(missing_ok=True)
        import burst
        for ident in bursts:
            shutil.rmtree(burst.workdir(store,ident),ignore_errors=True)
        return {"ok": True}

    @app.get("/api/projects/<pid>/history")
    def history(pid):
        with store.db() as db:
            project(db, pid)
            before = request.args.get("before", 2**62, type=int)
            events = db.execute(
                """SELECT id,label,created,json_extract(state,'$.prompt') AS prompt,
                      state IS NOT NULL AS restorable FROM history WHERE project=? AND id<? ORDER BY id DESC LIMIT 60""",
                (pid, min(before, 2**62)),
            ).fetchall()
        return {"items": [dict(r) for r in events]}

    @app.get("/api/projects/<pid>/history/<int:n>")
    def recall(pid, n):
        with store.db() as db:
            project(db, pid)
            event = db.execute(
                "SELECT state FROM history WHERE id=? AND project=?", (n, pid)
            ).fetchone()
            check(event and event[0], "Snapshot unavailable.", 404)
            return {"state": json.loads(event[0])}

    @app.get("/api/media/<ident>")
    def serve(ident):
        with store.db() as db:
            row = db.execute(
                "SELECT info FROM media m JOIN projects p ON m.project=p.id WHERE m.id=? AND p.owner=?",
                (ident, g.user["id"]),
            ).fetchone()
        check(row, "Media unavailable.", 404)
        item = json.loads(row[0])
        thumb = "thumb" in request.args and item["kind"] != "audio"
        name = ident + ".thumb.jpg" if thumb else item["file"]
        return send_file(
            store.files / name,
            conditional=True,
            as_attachment="download" in request.args,
            download_name=re.sub(r"[^A-Za-z0-9 ._-]", "_", item["name"])[:90] + Path(name).suffix,
        )

    @app.post("/api/projects/<pid>/artwork/search")
    def artwork_search(pid):
        rate("artwork", 200, 600)
        obj = data()
        with store.db() as db:
            project(db, pid)
        q = obj.get("query", "")
        check(isinstance(q, str) and 0 < len(q.strip()) <= 500, "Enter search keywords (up to 500 characters).")
        source = obj.get("source", "all")
        check(isinstance(source,str) and source in ("all","website","commons-video","flickr","stocksnap")+artwork_repository.SOURCES,"Unknown artwork source.")
        probe=obj.get("probe") is True
        context=obj.get("context")
        hint=""
        transport=obj.get("transport","server")
        check(transport in ("browser","server"),"Unknown artwork connection.")
        supported=artwork_repository.BROWSER_SOURCES if transport=="browser" else artwork_repository.SOURCES+("website","commons-video","flickr","stocksnap")
        check(source=="all" or source in supported,"This repository requires the Studio server connection.")
        names=list(artwork_repository.BROWSER_SOURCES if transport=="browser" else artwork_repository.SOURCES) if source=="all" else [source]
        if probe:
            q="forest"
        elif context is not None:
            check(isinstance(context,list) and len(context)<=4 and all(isinstance(x,str) and len(x)<=500 for x in context),"Invalid caption context.")
            q,hint=artwork_repository.resolve_query(q,context)
            if not q:
                return {"query":"","queries":[],"items":[],"errors":[],"sourceCount":len(names),"unavailable":False,
                        "skipped":True,"hint":hint}
        plan=artwork_repository.query_plan(q)
        if transport=="browser":
            from itsdangerous import URLSafeTimedSerializer
            ticket=URLSafeTimedSerializer(store.cookie,salt="artwork-browser-plan-v1").dumps([g.user["id"],pid,plan,names])
            return {"query":plan[0],"queries":plan,"hint":hint,"items":[],"errors":[],"sourceCount":len(names),
                    "probe":probe,"transport":"browser","planToken":ticket,
                    "requests":artwork_repository.browser_requests(plan,names)}
        check(artwork_busy.acquire(blocking=False),"Artwork search is busy. Wait for the current searches to finish.",429)
        try:
            if source=="website":
                site=obj.get("website","")
                check(isinstance(site,str) and len(site)<=2000,"Enter a public website URL.")
                kind=obj.get("kind","all")
                check(kind in ("all","image","video"),"Invalid website asset type.")
                results,errors,count=website_artwork.search(site,q,obj.get("permission") is True,kind,probe)
                errors=["website: "+e for e in errors]
                hint=f"Indexed {count} public pages · metadata/concept matching"
            else:
                results, errors = artwork_repository.search(q) if source=="all" else artwork_repository.search(q,source)
        finally:
            artwork_busy.release()
        # Server results are signed. Browser results use separately marked, browser-supplied metadata.
        from itsdangerous import URLSafeTimedSerializer
        signer = URLSafeTimedSerializer(store.cookie, salt="artwork-v1")
        status=[{"id":name,"error":next((e for e in errors if e.startswith(name+":")),"")} for name in names]
        if not probe:
            for item in results:
                item["token"] = signer.dumps([g.user["id"],pid,dict(item)])
        return {"query":plan[0],"queries":plan,"items":[] if probe else results,"errors":errors,
                "sourceCount":len(names),"sourceStatus":status,"unavailable":not results and len(errors)>=len(names),
                "hint":hint,"probe":probe,"candidateCount":len(results),
                "proxyConfigured":any(os.environ.get(k) for k in ("HTTP_PROXY","HTTPS_PROXY","ALL_PROXY","http_proxy","https_proxy","all_proxy"))}

    @app.post("/api/projects/<pid>/artwork/browser-results")
    def artwork_browser_results(pid):
        from itsdangerous import URLSafeTimedSerializer, BadData
        rate("artwork-browser-results",1200,600)
        check(request.content_length is not None and request.content_length<=2*1024**2,
              "Repository metadata exceeds the browser search limit.",413)
        with store.db() as db:
            project(db,pid)
        obj=data()
        try:
            owner,target,plan,names=URLSafeTimedSerializer(store.cookie,salt="artwork-browser-plan-v1").loads(
                obj.get("planToken",""), max_age=600)
        except (BadData,TypeError,ValueError):
            raise Problem("Browser search expired. Search again.")
        check(owner==g.user["id"] and target==pid,"Artwork unavailable.",403)
        name=obj.get("source");variant=obj.get("query")
        check(isinstance(name,str) and name in names and isinstance(variant,str) and variant in plan[:2],
              "Unrecognised browser search response.")
        try:
            results=artwork_repository.browser_results(name,obj.get("payload"),variant,plan)
        except (ValueError,TypeError,KeyError,AttributeError,IndexError,OverflowError):
            raise Problem("Invalid or unexpected browser repository data.",422)
        signer=URLSafeTimedSerializer(store.cookie,salt="artwork-v1")
        for item in results:
            item["token"]=signer.dumps([g.user["id"],pid,dict(item)])
        return {"items":results}

    @app.post("/api/projects/<pid>/artwork/preview")
    def artwork_preview(pid):
        from itsdangerous import URLSafeTimedSerializer, BadData
        rate("artwork-preview",180,600)
        with store.db() as db:
            project(db,pid)
        try:
            owner,target,item=URLSafeTimedSerializer(store.cookie,salt="artwork-v1").loads(data().get("token",""),max_age=3600)
        except (BadData,TypeError,ValueError):
            raise Problem("Search result expired. Search again.")
        check(owner==g.user["id"] and target==pid,"Artwork unavailable.",403)
        check(item.get("transport")!="browser","Preview uses the selected search connection.",400)
        check(preview_busy.acquire(blocking=False),"Preview service busy. Try again shortly.",429)
        try:
            content,mime=website_artwork.thumbnail(item) if item.get("transport")=="website" else artwork_repository.thumbnail(item)
            return Response(content,mimetype=mime)
        finally:
            preview_busy.release()

    @app.post("/api/projects/<pid>/artwork/import")
    def artwork_import(pid):
        from itsdangerous import URLSafeTimedSerializer, BadData
        rate("upload",80,600)
        with store.db() as db:
            row=project(db,pid)
            ratio=json.loads(row["state"])["ratio"]
        browser_upload=request.mimetype=="multipart/form-data"
        if browser_upload:
            check(request.content_length is not None and request.content_length<=21*1024**2,
                  "Artwork upload exceeds 20 MiB.",413)
        obj=request.form if browser_upload else data()
        try:
            owner, target, item = URLSafeTimedSerializer(store.cookie,salt="artwork-v1").loads(obj.get("token",""),max_age=3600)
        except (BadData,TypeError,ValueError):
            raise Problem("Search result expired. Search again.")
        check(owner==g.user["id"] and target==pid,"Artwork unavailable.",403)
        check(browser_upload==(item.get("transport")=="browser"),"Use the original artwork search connection.")
        def existing(db):
            for row in db.execute("SELECT info FROM media WHERE project=? ORDER BY rowid", (pid,)):
                info=json.loads(row["info"])
                attribution=info.get("attribution") or {}
                if info.get("origin")=="artwork" and artwork_repository.same_artwork(attribution,item) and (store.files/info["file"]).is_file():
                    return info
        with store.db() as db:
            project(db,pid)
            found=existing(db)
            if found: return found,200
            store.require_space(db,g.user["id"])
        check(busy.acquire(blocking=False),"Media processing is busy.",429)
        try:
            kind=item.get("kind","image")
            store.require_disk((350 if kind=="video" else 20)*1024**2)
            with tempfile.TemporaryDirectory(dir=store.root) as tmp:
                path=Path(tmp)/("artwork.mp4" if kind=="video" else "artwork.jpg")
                if browser_upload:
                    f=request.files.get("file")
                    fetched_url=obj.get("downloadedUrl","")
                    check(f is not None and fetched_url in (item.get("download_url"),item.get("fallback_url"),item.get("image"))
                          and artwork_repository.allowed(fetched_url),"Invalid browser artwork transfer.")
                    check(f.mimetype in artwork_repository.MIMES,"Unsupported browser image format.",415)
                    total=0
                    with path.open("wb") as out:
                        while chunk:=f.stream.read(65536):
                            total+=len(chunk)
                            check(total<=20*1024**2,"Artwork upload exceeds 20 MiB.",413)
                            out.write(chunk)
                    check(total>0,"Empty browser artwork upload.")
                    download_info={"url":fetched_url,"previewFallback":fetched_url==item.get("image") and fetched_url!=item.get("download_url"),
                                   "browserTransfer":True}
                else:
                    download_info=website_artwork.download(item,path) if item.get("transport")=="website" else artwork_repository.download(item,path)
                info=media.ingest(path,kind,store.files,uid(),ratio,**({"silent":True} if kind=="video" else {}))
            if download_info:
                item["importedFrom"]=download_info
            info.update(name=item["title"][:85] or "Artwork",origin="artwork",attribution=item)
            try:
                with store.db(True) as db:
                    project(db,pid)
                    found=existing(db)
                    if found:
                        (store.files/info["file"]).unlink(missing_ok=True)
                        (store.files/(info["id"]+".thumb.jpg")).unlink(missing_ok=True)
                        return found,200
                    store.require_space(db,g.user["id"],info["size"])
                    media_add(db,pid,info)
                    record(db,pid,"Imported artwork · browser-provided metadata" if browser_upload else "Imported licensed artwork")
            except Exception:
                (store.files/info["file"]).unlink(missing_ok=True)
                (store.files/(info["id"]+".thumb.jpg")).unlink(missing_ok=True)
                raise
            return info,201
        finally:
            busy.release()

    @app.get("/api/projects/<pid>/media-progress/<token>")
    def upload_progress(pid, token):
        with store.db() as db:
            project(db, pid)
        with upload_lock:
            stage = uploads.get((g.user["id"], pid, token))
        return {"stage": stage or "Waiting for server to receive upload"}

    @app.post("/api/projects/<pid>/timeline-gap")
    def timeline_gap(pid):
        rate("upload", 80, 600)
        return storyboard.timeline_gap_asset(store, pid, g.user["id"])

    @app.post("/api/projects/<pid>/media")
    def upload(pid):
        rate("upload", 80, 600)
        with store.db() as db:
            row = project(db, pid)
            ratio = json.loads(row["state"])["ratio"]
            store.require_space(db, g.user["id"])
        check(busy.acquire(blocking=False), "Media processing is busy. Please retry shortly.", 429)
        token = request.args.get("token", "")
        key = (g.user["id"], pid, token)
        def progress(stage):
            if re.fullmatch(r"[a-f0-9]{32}", token):
                with upload_lock:
                    uploads[key] = stage
            app.logger.info("Media import %s: %s", pid, stage)
        try:
            progress("Receiving and validating upload")
            file = request.files.get("file")
            check(file and file.filename, "Choose a media file.")
            ext = Path(file.filename).suffix.lower().lstrip(".")
            kind = media.EXT.get(ext)
            check(kind, "Use JPG, PNG, WebP, GIF, MP4, MOV, WebM or an audio file.")
            store.require_disk(request.content_length or 0)
            with tempfile.TemporaryDirectory(dir=store.root) as tmp:
                path = Path(tmp) / ("in." + ext)
                file.save(path)
                check(
                    0 < path.stat().st_size <= media.LIMITS[kind] * 1024**2,
                    f"Empty file or over {media.LIMITS[kind]} MiB.",
                    413,
                )
                info = media.ingest(path, kind, store.files, uid(), ratio, progress=progress)
            progress("Saving to project library")
            info.update(name=Path(file.filename).stem.strip()[:85] or "Untitled", origin="upload")
            try:
                with store.db(True) as db:
                    project(db, pid)
                    store.require_space(db, g.user["id"], info["size"])
                    media_add(db, pid, info)
                    record(db, pid, "Added " + info["name"])
            except Exception:
                (store.files / info["file"]).unlink(missing_ok=True)
                (store.files / (info["id"] + ".thumb.jpg")).unlink(missing_ok=True)
                raise
            return info, 201
        except Exception as exc:
            app.logger.warning("Media import failed: %s", type(exc).__name__)
            raise
        finally:
            with upload_lock:
                uploads.pop(key, None)
            busy.release()

    @app.post("/api/projects/<pid>/extract-audio")
    def extract_audio(pid):
        """Create a reusable soundtrack from the audio stream of a project video."""
        rate("extract", 30, 600)
        obj = data()
        with store.db() as db:
            project(db, pid)
            item = mapping(db, pid).get(str(obj.get("id")))
            check(item and item["kind"] == "video", "Choose a video from this project.")
            check(item.get("sound"), "This video has no audio track.")
            store.require_space(db, g.user["id"])
        check(busy.acquire(blocking=False), "Media processing is busy.", 429)
        try:
            with tempfile.TemporaryDirectory(dir=store.root) as tmp:
                path = Path(tmp) / "soundtrack.mp3"
                media.ff("-i", store.files / item["file"], "-vn", "-map", "0:a:0",
                         "-t", "1200", "-c:a", "libmp3lame", "-b:a", "256k", path)
                info = media.ingest(path, "audio", store.files, uid(), "16:9")
            info.update(name=("Audio · " + item["name"])[:85], origin="extracted", audioOf=item["id"])
            try:
                with store.db(True) as db:
                    project(db, pid)
                    store.require_space(db, g.user["id"], info["size"])
                    media_add(db, pid, info)
                    record(db, pid, "Extracted audio from " + item["name"])
            except Exception:
                (store.files / info["file"]).unlink(missing_ok=True)
                raise
            return info, 201
        finally:
            busy.release()

    @app.post("/api/projects/<pid>/extract")
    def extract(pid):
        rate("extract", 30, 600)
        obj = data()
        with store.db() as db:
            project(db, pid)
            item = mapping(db, pid).get(str(obj.get("id")))
            check(item and item["kind"] == "video", "Select a video from the current project.")
            store.require_space(db, g.user["id"])
            op = obj.get("operation", "extract")
            check(op in ("extract", "freeze", "reverse", "last-frame"), "Unknown clip operation.")
            if op == "last-frame":
                check(dreamshaper.status(public)["available"],"Local DreamShaper is unavailable.",503)
                raw=obj.get("start")
                check(type(raw) in (int,float) and math.isfinite(raw) and 0<raw<=item["duration"]+.003,
                      "Choose a valid clip out point.")
                start=round(min(raw,item["duration"]),6)
                # Do not extract from a growing checkpoint. Completed prefix and
                # actual decoded frame are immutable once the job is terminal.
                check(not db.execute(f"SELECT 1 FROM jobs WHERE project=? AND output=? AND status IN {ACTIVE}",(pid,item["id"])).fetchone(),
                      "Wait for this video to finish.",409)
                cached=next((a for a in mapping(db,pid).values() if a.get("frameOf")==item["id"] and a.get("frameEnd")==start),None)
                if cached:
                    return cached,200
                recipe=item.get("burstRecipe")
                if not recipe:
                    row=db.execute("SELECT state FROM jobs WHERE project=? AND output=? AND kind='burst' ORDER BY created DESC LIMIT 1",(pid,item["id"])).fetchone()
                    if row:
                        import burst
                        saved=json.loads(row["state"])
                        recipe=burst.recipe(saved["burstTask"],saved["burstResult"].get("published",0))
                if not recipe:
                    gen=item.get("imageGeneration") or {}
                    recipe=dict(prompt=gen.get("prompt") or "",model=dreamshaper.MODEL,quality="preview",
                                frequency=2,unit="fps",continuity="previous",localStrength=.15,localGuidance=4)
            else:
                start = number(obj.get("start"), 0, item["duration"])
        length = obj.get("duration")
        if op == "extract":
            check(
                type(length) is int
                and 4 <= length <= 30
                and start + length <= item["duration"] + 0.001,
                "Choose 4–30 whole seconds within the source video.",
            )
        elif op == "reverse":
            length = number(length, 0.024, 1200)
            check(start + length <= item["duration"] + 0.003, "Choose a range within the video.")
        elif op == "freeze":
            check(start < item["duration"], "Place the playhead inside the video.")
        check(busy.acquire(blocking=False), "Media processing is busy.", 429)
        try:
            with tempfile.TemporaryDirectory(dir=store.root) as tmp:
                src = store.files / item["file"]
                path = Path(tmp) / "clip.mp4"
                detail = {}
                if op == "freeze":
                    path = path.with_suffix(".png")
                    # Seek to the start of the 24 fps frame, avoiding upward seek rounding.
                    frame = max(0, int(start * 24 + 0.0001) / 24 - 0.0001)
                    media.ff("-ss", f"{frame:.6f}", "-i", src, "-map", "0:v:0", "-frames:v", 1, path)
                    label = f"Still · {start:g}s"
                    detail = dict(frameOf=item["id"], frameAt=start)
                elif op == "last-frame":
                    path=path.with_suffix(".png")
                    actual=media.last_visible_frame(src,start,path)
                    label="Last frame"
                    detail=dict(frameOf=item["id"],frameAt=actual,frameEnd=start,burstRecipe=recipe)
                elif op == "reverse":
                    media.reverse_video(src, start, length, item["sound"], path)
                    label = "Reverse"
                    detail = dict(reverseOf=item["id"], reverseStart=start, reverseLength=length)
                else:
                    media.ff(
                        "-ss",
                        start,
                        "-i",
                        src,
                        "-t",
                        length,
                        "-map",
                        "0:v:0",
                        "-map",
                        "0:a:0?",
                        "-vf",
                        "fps=24",
                        *media.CODEC,
                        *media.AAC,
                        "-movflags",
                        "+faststart",
                        path,
                    )
                    label = f"{start:g}s–{start+length:g}s"
                kind = "image" if op in ("freeze","last-frame") else "video"
                info = media.ingest(path, kind, store.files, uid(), "16:9", native=True)
            info.update(
                name=item["name"][:55] + " · " + label,
                origin="clip" if op == "extract" else op,
                **detail,
            )
            try:
                with store.db(True) as db:
                    project(db, pid)
                    store.require_space(db, g.user["id"], info["size"])
                    media_add(db, pid, info)
                    record(db, pid, "Extracted " + info["name"])
            except Exception:
                (store.files / info["file"]).unlink(missing_ok=True)
                (store.files / (info["id"] + ".thumb.jpg")).unlink(missing_ok=True)
                raise
            return info, 201
        finally:
            busy.release()

    @app.post("/api/projects/<pid>/procedural-preview")
    def procedural_preview(pid):
        import procedural
        obj = data()
        settings = procedural.normalize(obj.get("settings", {}))
        check(not public or settings["engine"] != "metal", "Metal is local only.", 503)
        start = number(obj.get("start"), 0, 1199.9)
        duration = number(obj.get("duration"), .1, 120)
        check(start + duration <= 1200.00001, "Invalid preview range.")
        with store.db() as db:
            row = project(db, pid)
            assets = mapping(db, pid)
            state = normalize(obj.get("state", json.loads(row["state"])), assets)
        check(preview_busy.acquire(blocking=False), "Preview renderer busy; try again shortly.", 429)
        try:
            store.require_disk(64*1024**2)
            return procedural.preview(state, assets, store.files, settings, start, duration)
        finally:
            preview_busy.release()

    @app.get("/api/projects/<pid>/jobs")
    def listing(pid):
        with store.db() as db:
            project(db, pid)
            return {"items": jobs(db, pid)}

    @app.get("/api/projects/<pid>/jobs/<jid>/storyboard")
    def storyboard_result(pid, jid):
        with store.db() as db:
            project(db, pid)
            job = db.execute("SELECT * FROM jobs WHERE project=? AND id=?", (pid, jid)).fetchone()
            check(job and job["kind"] in storyboard.KINDS, "Storyboard job unavailable.", 404)
            state = json.loads(job["state"])
            return dict(id=jid, kind=job["kind"], status=job["status"], message=job["message"],
                        source=storyboard.music(state, mapping(db, pid)), draft=state.get("storyboard"),
                        plan=state.get("storyboardTask", {}).get("plan", []),
                        result=state.get("storyboardResult", {}), ratio=state["ratio"])

    def burst_job(db, pid, jid):
        project(db, pid)
        row = db.execute("SELECT * FROM jobs WHERE project=? AND id=? AND kind='burst'",(pid,jid)).fetchone()
        check(row,"Burst job unavailable.",404)
        return row

    @app.get("/api/projects/<pid>/jobs/<jid>/burst")
    def burst_result(pid,jid):
        with store.db() as db:
            row = burst_job(db,pid,jid)
            state = json.loads(row["state"])
            assets = mapping(db,pid)
            return dict(id=jid,status=row["status"],message=row["message"],cancelRequested=bool(row["cancel_requested"]),
                        output=row["output"],asset=assets.get(row["output"]),task=state["burstTask"],result=state["burstResult"])

    @app.get("/api/projects/<pid>/jobs/<jid>/burst/preview")
    def burst_preview(pid,jid):
        import burst
        with store.db() as db:
            row = burst_job(db,pid,jid)
            path = burst.preview_path(store,jid,json.loads(row["state"]))
            check(path and path.is_file(),"Burst preview not available.",404)
            try:
                response=send_file(path,mimetype="image/webp",conditional=False)
            except FileNotFoundError:
                check(False,"Burst preview not available.",404)
            response.headers["Cache-Control"]="private, no-store"
            return response

    @app.post("/api/projects/<pid>/jobs/<jid>/burst/stop")
    def burst_stop(pid,jid):
        with store.db(True) as db:
            row=burst_job(db,pid,jid)
            if row["status"] not in ("completed","failed"):
                db.execute("UPDATE jobs SET cancel_requested=1,message=?,updated=? WHERE id=?",
                           ("Stopping burst · keeping completed frames",time.time(),jid))
        return {"ok":True}

    @app.post("/api/projects/<pid>/jobs/<jid>/burst/finalize")
    def burst_finalize(pid,jid):
        import burst
        with store.db(True) as db:
            row=burst_job(db,pid,jid)
            state=json.loads(row["state"]);result=state["burstResult"]
            check(row["status"]=="failed" and result["generated"]>result["published"] and burst.workdir(store,jid).is_dir(),
                  "No unpublished burst frames to finalize.",409)
            check(not db.execute(f"SELECT 1 FROM jobs j JOIN projects p ON p.id=j.project WHERE p.owner=? AND j.status IN {ACTIVE}",(g.user["id"],)).fetchone(),
                  "Wait for the current job to finish.",409)
            db.execute("UPDATE jobs SET status='waiting',cancel_requested=1,due=?,updated=?,message=? WHERE id=?",
                       (time.time(),time.time(),"Finalizing retained burst frames",jid))
        return {"id":jid},202

    @app.get("/api/projects/<pid>/jobs/<jid>/procedural")
    def procedural_result(pid, jid):
        with store.db() as db:
            project(db, pid)
            job = db.execute("SELECT * FROM jobs WHERE project=? AND id=? AND kind='procedural'", (pid,jid)).fetchone()
            check(job, "Procedural job unavailable.", 404)
            state = json.loads(job["state"])
            return dict(id=jid, status=job["status"], output=job["output"], task=state["proceduralTask"])

    def failed_export(db, pid, jid):
        project(db, pid)
        job = db.execute("SELECT * FROM jobs WHERE project=? AND id=? AND kind='export' AND status='failed'",
                         (pid, jid)).fetchone()
        check(job, "Failed export unavailable.", 404)
        return job

    @app.get("/api/projects/<pid>/jobs/<jid>/download")
    def download_export(pid, jid):
        with store.db() as db:
            failed_export(db, pid, jid)
            path = store.finished_export(jid)
            check(path.is_file(), "No retained MP4. Retry the export to render again.", 404)
            # Open via send_file while the project still exists. Supports Range requests.
            return send_file(path, conditional=True, as_attachment=True,
                             download_name="QBRIQ-export-" + jid[:8] + ".mp4", mimetype="video/mp4")

    @app.post("/api/projects/<pid>/jobs/<jid>/retry-export")
    def retry_export(pid, jid):
        rate("jobs", 40, 600)
        with store.db(True) as db:
            job = failed_export(db, pid, jid)
            check(not db.execute(
                f"""SELECT 1 FROM jobs j JOIN projects p ON p.id=j.project
                    WHERE p.owner=? AND j.status IN {ACTIVE}""", (g.user["id"],)).fetchone(),
                "One job is already running in your workspace.", 409)
            state = json.loads(job["state"])
            path = store.finished_export(jid)
            if path.is_file():
                store.require_space(db, g.user["id"], path.stat().st_size)
            else:
                assets = mapping(db, pid)
                check(state.get("shots") and all(c["id"] in assets for c in state["shots"] + state.get("music", [])),
                      "The original export's source files are no longer available.")
                store.require_export_space(db, g.user["id"], state, jid)
            now = time.time()
            db.execute("UPDATE jobs SET status='waiting',message=?,updated=?,due=?,attempts=0 WHERE id=?",
                       ("Saving existing MP4" if path.is_file() else "Retrying saved export", now, now, jid))
            record(db, pid, "Retried MP4 export", None)
        return {"id": jid}, 202

    @app.delete("/api/projects/<pid>/jobs/<jid>/retained")
    def discard_export(pid, jid):
        with store.db(True) as db:
            failed_export(db, pid, jid)
            store.finished_export(jid).unlink(missing_ok=True)
            db.execute("UPDATE jobs SET message=?,updated=? WHERE id=?",
                       ("Retained MP4 removed. Retry export to render again.", time.time(), jid))
        return {"ok": True}

    @app.post("/api/projects/<pid>/jobs")
    def enqueue(pid):
        rate("jobs", 40, 600)
        obj = data()
        kind = obj.get("kind")
        check(kind in ("muse", "export", "procedural","burst") + storyboard.KINDS, "Unsupported job.")
        with store.db(True) as db:
            row = project(db, pid)
            check(
                row["revision"] == obj.get("revision"), "Reload this project before generating.", 409
            )
            existing = db.execute(
                "SELECT id FROM jobs WHERE project=? AND id=?", (pid, obj.get("id"))
            ).fetchone()
            if existing:
                return {"id": existing[0]}
            check(
                not db.execute(
                    f"""SELECT 1 FROM jobs j JOIN projects p ON j.project=p.id
                       WHERE p.owner=? AND j.status IN {ACTIVE}""",
                    (g.user["id"],),
                ).fetchone(),
                "One job is already running in your workspace.",
                409,
            )
            if kind != "export":
                store.require_space(db, g.user["id"])
            assets = mapping(db, pid)
            state = normalize(json.loads(row["state"]), assets)
            price = 0
            resume_remote = None
            if kind == "burst":
                import burst
                check(dreamshaper.status(public)["available"],"Local DreamShaper model is unavailable on this system.",503)
                task=burst.enqueue(state,assets,obj,pid)
                burst.require_space(store,db,g.user["id"],task)
            elif kind == "procedural":
                import procedural
                check(not public or not isinstance(obj.get("settings"), dict) or obj["settings"].get("engine") != "metal", "Metal is local only.", 503)
                task = procedural.enqueue(state, assets, obj, pid)
                procedural.require_space(store, db, g.user["id"], task)
            elif kind != "export":
                # Check the actual snapshotted provider after building/resuming the task.
                if kind == "muse":
                    price = quote(state, assets)
                elif kind == "storyboard" and obj.get("resume"):
                    check(isinstance(obj["resume"], str) and re.fullmatch("[a-f0-9]{32}", obj["resume"]),
                          "Invalid storyboard job ID.")
                    prior = db.execute("SELECT * FROM jobs WHERE project=? AND id=? AND kind='storyboard' AND status='failed'",
                                       (pid, obj["resume"])).fetchone()
                    check(prior, "Failed storyboard job unavailable.", 404)
                    old = json.loads(prior["state"])
                    old_plan = old.get("storyboardTask", {}).get("plan", [])
                    if not storyboard.direct_image_task(old_plan):
                        check(storyboard.music(old, assets) == storyboard.music(state, assets),
                              "The soundtrack changed. Review the captions again.")
                    results = old.get("storyboardResult", {}).get("images", [])
                    plan = old["storyboardTask"]["plan"]
                    check(len(results) < len(plan) and all(i in assets for i in results),
                          "No remaining images or missing generated media.")
                    # A resume is an explicit new request. Reuse completed images, not a previously
                    # interrupted provider call, and never charge again for already saved images.
                    state = old
                    state["storyboardTask"].pop("openaiReady",None)
                    price = storyboard.batch_price(state["storyboard"],plan[len(results):])
                    if state["storyboard"].get("model","meta") in storyboard.xai.MODELS:
                        resume_remote = prior["remote"]
                        task = state["storyboardTask"]
                        # A 404 from polling a saved image ID means the result cannot
                        # be retrieved. Only explicit user resume authorizes a fresh
                        # billable synchronous generation; never silently resubmit.
                        if (resume_remote and not storyboard.xai.video(state["storyboard"]["model"])
                                and (prior["message"] or "").startswith("xAI HTTP 404")):
                            resume_remote = None
                            task.pop("xaiBase", None)
                            task["xaiStandard"] = True
                        # An old 404 was a rejected request, not an accepted render.
                        # Only on an explicit resume, recheck the alternative official
                        # host and use the standard image request shape when possible.
                        if not resume_remote and not task.get("xaiReady") and (prior["message"] or "").startswith("xAI HTTP 404"):
                            previous_base = task.pop("xaiBase", storyboard.xai.API)
                            task["xaiPrefer"] = storyboard.xai.COMPAT_API if previous_base == storyboard.xai.API else storyboard.xai.API
                            task["xaiStandard"] = not storyboard.xai.video(state["storyboard"]["model"])
                else:
                    price = storyboard.enqueue_task(kind, state, assets, dict(obj, project=pid))
                uses_openai = kind == "storyboard" and state.get("storyboard",{}).get("model") in storyboard.openai_images.MODELS
                uses_xai = kind == "storyboard" and state.get("storyboard",{}).get("model") in storyboard.xai.MODELS
                uses_local = kind == "storyboard" and state.get("storyboard",{}).get("model") == dreamshaper.MODEL
                if kind == "caption" and state.get("storyboardTask", {}).get("engine") == "whisper":
                    check(not public, "Local captions are available on private installations only.", 403)
                elif uses_local:
                    check(dreamshaper.status(public)["available"], "Local image generation is unavailable on this system.", 503)
                elif uses_openai:
                    check(store.provider_key(db,g.user["id"],"openai"),"Add your OpenAI API key in Settings.")
                    check(obj.get("confirmOpenai") is True,"Confirm variable OpenAI image charges before sending.")
                elif uses_xai:
                    check(store.provider_key(db,g.user["id"],"xai"),"Add your own xAI API key in Settings.")
                else:
                    check(db.execute("SELECT token FROM users WHERE id=?", (g.user["id"],)).fetchone()[0],
                          "Add your own Meta API key in Settings.",400)
                if price is not None:
                    check(type(obj.get("cents")) is int and obj["cents"] == price,
                          "Review the estimated price before sending.")
            else:
                check(state["shots"], "Add a shot to the timeline first.")
                from caption_overlay import current_rows, normalize_style
                style = normalize_style(state.get("captionStyle", {}))
                include = obj.get("burnCaptions", style["burnIn"])
                check(type(include) is bool, "Invalid caption export setting.")
                if include:
                    check(current_rows(state, assets), "Save captions timed to the current soundtrack before including them in an export.")
                state["captionStyle"] = dict(style, burnIn=include)
                from creative import normalize as normalize_export_style
                # Export settings are snapshotted. Existing clients and timeline
                # references continue to use the original clean renderer.
                state["exportStyle"] = normalize_export_style(obj.get("creative", {}))
                import metal_fx
                if metal_fx.post_enabled(state["exportStyle"]):
                    check(not public and metal_fx.available(), "Metal export effects require local macOS Metal support.", 503)
                cut = obj.get("exportRange")
                if cut is not None:
                    check(isinstance(cut, dict) and type(cut.get("start")) is int
                          and type(cut.get("frames")) is int and cut["start"] >= 0
                          and cut["frames"] > 0 and cut["start"] + cut["frames"] <= round(sum(s["duration"] for s in state["shots"]) * 24),
                          "Choose a valid export range.")
                    state["exportRange"] = {"start": cut["start"], "frames": cut["frames"]}
                store.require_export_space(db, g.user["id"], state)
            ident = obj.get("id")
            check(
                isinstance(ident, str) and re.fullmatch("[a-f0-9]{32}", ident), "Invalid request ID."
            )
            now = time.time()
            db.execute(
                """INSERT INTO jobs(id,project,kind,status,state,price,created,updated,due,remote)
                       VALUES(?,?,?,'waiting',?,?,?,?,?,?)""",
                (ident, pid, kind, dumps(state), price, now, now, now, resume_remote),
            )
            labels = {"muse": "Requested Muse video", "export": "Started MP4 export",
                      "caption": "Requested vocal transcription", "align": "Requested lyrics correction",
                      "storyboard": "Requested storyboard images", "procedural": "Queued procedural graphics clip", "burst":"Queued DreamShaper burst"}
            record(db, pid, "Started test MP4 export" if kind == "export" and state.get("exportRange") else labels[kind], None if kind in storyboard.KINDS or kind in ("procedural","burst") or (kind == "export" and state.get("exportRange")) else state)
        return {"id": ident}, 202

    # Mount the original motion engine under an isolated URL and cookie scope.
    from motion_stage.host import create_app as create_motion_stage
    from werkzeug.middleware.dispatcher import DispatcherMiddleware
    from werkzeug.wrappers import Response
    motion = create_motion_stage({"STAGE_INSTANCE": str(store.root / "motion-stage"),
        "SESSION_COOKIE_NAME": "qbriq_motion", "SESSION_COOKIE_PATH": "/stage",
        "SESSION_COOKIE_SECURE": public, "TRUSTED_HOSTS": app.config["TRUSTED_HOSTS"]})
    def stage_gate(environ, start_response):
        with app.request_context(environ):
            with store.db() as db:
                authorized = db.execute("SELECT id, login FROM users WHERE id=?", (session.get("user"),)).fetchone()
            if not authorized:
                return Response("Open 3D Stage from your signed-in QBRIQ workspace.", status=401)(environ, start_response)
        environ["qbriq.stage.identity"] = (authorized["id"], authorized["login"])
        return motion(environ, start_response)
    app.wsgi_app = DispatcherMiddleware(app.wsgi_app, {"/stage": stage_gate})
    return app
