"""Persistence, project schema and validation shared by HTTP and the render worker."""

import hashlib
import json
import math
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import time
import uuid
from contextlib import contextmanager, ExitStack
from cryptography.fernet import Fernet
from media import SIZES, RATES, soundtrack

BASE = Path(__file__).resolve().parent
VERSION = json.loads((BASE / "version.json").read_text())["version"]
ACTIVE = "('waiting','preparing','submitting','queued','in_progress','downloading','rendering')"
DISK_RESERVE = 512 * 1024**2

def storage_size(n):
    return f"{n / 1024**3:.2f} GiB"
SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
 id TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, password TEXT, token BLOB, created REAL);
CREATE TABLE IF NOT EXISTS provider_keys(
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 provider TEXT NOT NULL, token BLOB NOT NULL, PRIMARY KEY(owner,provider));
CREATE TABLE IF NOT EXISTS projects(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users, name TEXT, state TEXT,
 revision INTEGER DEFAULT 0, updated REAL);
CREATE TABLE IF NOT EXISTS media(
 id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects ON DELETE CASCADE,
 info TEXT, created REAL);
CREATE TABLE IF NOT EXISTS history(
 id INTEGER PRIMARY KEY, project TEXT NOT NULL REFERENCES projects ON DELETE CASCADE,
 label TEXT, state TEXT, created REAL);
CREATE TABLE IF NOT EXISTS jobs(
 id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects ON DELETE CASCADE,
 kind TEXT, status TEXT, state TEXT, price INTEGER, remote TEXT, output TEXT, message TEXT,
 created REAL, updated REAL, due REAL, attempts INTEGER DEFAULT 0, files TEXT DEFAULT '[]', cancel_requested INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS by_user ON projects(owner,updated);
CREATE INDEX IF NOT EXISTS by_project ON media(project);
CREATE INDEX IF NOT EXISTS by_event ON history(project,id);
CREATE INDEX IF NOT EXISTS work ON jobs(status,due);
"""


class Problem(ValueError):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


def uid():
    return uuid.uuid4().hex


def check(value, message, status=400):
    if not value:
        raise Problem(message, status)


def dumps(x):
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def new_state():
    return dict(
        prompt="",
        mode="create",
        duration=10,
        ratio="16:9",
        refs=[],
        previous=None,
        song=None,
        offset=0,
        cue=0,
        guide=False,
        shots=[],
    )


def record(db, pid, label, state=None):
    db.execute(
        "INSERT INTO history(project,label,state,created) VALUES(?,?,?,?)",
        (pid, label, dumps(state) if state else None, time.time()),
    )
    db.execute("UPDATE projects SET updated=? WHERE id=?", (time.time(), pid))


def mapping(db, pid):
    rows = db.execute("SELECT info FROM media WHERE project=? ORDER BY created DESC", (pid,))
    return {v["id"]: v for v in (json.loads(row[0]) for row in rows)}


def media_add(db, pid, info):
    db.execute("INSERT INTO media VALUES (?,?,?,?)", (info["id"], pid, dumps(info), time.time()))


def copy_project_records(db, source, name, assets, ids):
    """Publish a complete, independent project in the caller's write transaction."""
    old, pid = source["id"], uid()
    media_rows = db.execute("SELECT id,created FROM media WHERE project=? ORDER BY rowid", (old,)).fetchall()
    check(
        {row["id"] for row in media_rows} == ids.keys(),
        "Media changed during the copy. Duplicate the project again to include the changes.",
        409,
    )

    def mapped(ident):
        check(ident in ids, "A project media reference is missing. The copy was cancelled.", 409)
        return ids[ident]

    def snapshot(raw):
        # Remap only typed references. Prompt text and numbered @Image tags are literal.
        state = json.loads(raw)
        for key in ("song", "previous"):
            if state.get(key):
                state[key] = mapped(state[key])
        if "refs" in state:
            state["refs"] = [mapped(ident) for ident in state["refs"]]
        for track in ("shots", "music"):
            for clip in state.get(track, []):
                clip["id"] = mapped(clip["id"])
        if state.get("storyboard"):
            for clip in state["storyboard"]["source"]:
                clip["id"] = mapped(clip["id"])
        for shot in state.get("storyboardTask", {}).get("plan", []):
            target = shot.get("clipImage") or shot.get("playheadImage")
            if target and target.get("project") == old:
                target["project"] = pid
                if "clip" in target:
                    target["clip"]["id"] = mapped(target["clip"]["id"])
                for clip in target["timeline"] + target.get("placement", []):
                    if "id" in clip:
                        clip["id"] = mapped(clip["id"])
        task = state.get("proceduralTask")
        if task and task.get("project") == old:
            task["project"] = pid
            for clip in task["timeline"] + task["music"] + task["placement"]:
                if "id" in clip:
                    clip["id"] = mapped(clip["id"])
        burst = state.get("burstTask")
        if burst and burst.get("project") == old:
            burst["project"] = pid
            burst["reference"] = mapped(burst["reference"])
            for clip in burst["timeline"] + burst["music"]:
                clip["id"] = mapped(clip["id"])
            # Private recovery segments belong only to the original job.
            result = state.get("burstResult", {})
            if result.get("generated",0) > result.get("published",0):
                result["generated"] = result["published"]
        result = state.get("storyboardResult")
        if result and "images" in result:
            result["images"] = [mapped(ident) for ident in result["images"]]
        return state

    state = snapshot(source["state"])
    db.execute(
        "INSERT INTO projects(id,owner,name,state,updated) VALUES(?,?,?,?,?)",
        (pid, source["owner"], name, dumps(state), time.time()),
    )
    for row in media_rows:
        asset = assets[row["id"]]
        ident = mapped(row["id"])
        info = dict(asset, id=ident, file=ident + Path(asset["file"]).suffix)
        for key in ("frameOf", "reverseOf", "audioOf"):
            if info.get(key):
                info[key] = mapped(info[key])
        if info.get("imageGeneration"):
            gen = dict(info["imageGeneration"])
            gen["references"] = [ids[i] for i in gen.get("references", []) if i in ids]
            info["imageGeneration"] = gen
        db.execute("INSERT INTO media VALUES(?,?,?,?)", (ident, pid, dumps(info), row["created"]))

    for event in db.execute("SELECT * FROM history WHERE project=? ORDER BY id", (old,)):
        saved = dumps(snapshot(event["state"])) if event["state"] else None
        db.execute(
            "INSERT INTO history(project,label,state,created) VALUES(?,?,?,?)",
            (pid, event["label"], saved, event["created"]),
        )
    # Terminal history only. Never copy an active task, upload handles or retry state.
    for job in db.execute(
        "SELECT * FROM jobs WHERE project=? AND status IN ('completed','failed')", (old,)
    ):
        message = job["message"] or job["status"]
        db.execute(
            """INSERT INTO jobs(id,project,kind,status,state,price,remote,output,message,created,updated)
               VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
            (
                uid(), pid, job["kind"], job["status"], dumps(snapshot(job["state"])),
                job["price"], job["remote"], mapped(job["output"]) if job["output"] else None,
                "Copied · " + message.removeprefix("Copied · "), job["created"], job["updated"],
            ),
        )
    record(db, pid, "Duplicated from " + source["name"], state)
    return pid


def number(v, low, high):
    check(
        type(v) in (int, float) and math.isfinite(v) and low <= v <= high, "Invalid time or duration."
    )
    return round(v, 3)


def normalize(raw, assets):
    s = new_state()
    check(isinstance(raw, dict), "Missing project settings.")
    for key in s:
        if key in raw:
            s[key] = raw[key]
    check(
        isinstance(s["prompt"], str) and len(s["prompt"]) <= 6000, "Prompt exceeds 6,000 characters."
    )
    check(isinstance(s["ratio"], str) and s["ratio"] in SIZES, "Choose a supported aspect ratio.")
    check(s["mode"] in ("create", "edit", "continue"), "Choose a generation mode.")
    check(type(s["duration"]) is int and 4 <= s["duration"] <= 30, "Use 4 to 30 whole seconds.")

    def media(ident, types):
        check(
            isinstance(ident, str) and ident in assets and assets[ident]["kind"] in types,
            "Media is unavailable in this project.",
        )
        return assets[ident]

    def clips(key, kinds):
        rows = raw.get(key, [])
        check(isinstance(rows, list) and len(rows) <= 1200, "Use up to 1200 clips on each track.")
        result = []
        for clip in rows:
            check(isinstance(clip, dict), "Invalid timeline clip.")
            item = media(clip.get("id"), kinds)
            speed = clip.get("speed", 1)
            check(type(speed) in (float, int) and speed in RATES, "Choose a supported clip speed.")
            start = number(clip.get("start", 0), 0, item["duration"])
            length = number(clip.get("duration"), 0.01 if item["kind"] == "audio" else 0.001, 1200)
            if item["kind"] == "image":
                check(speed == 1, "Use length to adjust a still image.")
            else:
                check(
                    start + length * speed <= item["duration"] + 0.003,
                    "Clip extends past the end of the source.",
                )
            entry = dict(id=item["id"], duration=length, start=start)
            if speed != 1:
                entry["speed"] = speed
            if key == "shots":
                framing = clip.get("fit", "contain")
                check(isinstance(framing, str) and framing in ("contain", "cover"),
                      "Choose Fill frame or Entire image.")
                if framing == "cover":
                    entry["fit"] = framing
            result.append(entry)
        check(sum(x["duration"] for x in result) <= 1200.001, "Timeline exceeds 20 minutes.")
        return result

    s["shots"] = clips("shots", ("video", "image"))
    # Store frame indices, independent of output duration. A shortened timeline
    # can invalidate the range without preventing edits or saves.
    cut = raw.get("timelineRef")
    if cut is not None:
        check(
            isinstance(cut, dict)
            and type(cut.get("start")) is int and 0 <= cut["start"] <= 28800
            and type(cut.get("frames")) is int and 96 <= cut["frames"] <= 720,
            "Choose a timeline reference of 4 to 30 seconds.",
        )
        s["timelineRef"] = {"start": cut["start"], "frames": cut["frames"]}
    if s["previous"] is not None:
        media(s["previous"], ("video",))
    if "music" in raw:
        s["music"] = clips("music", ("audio",))
        first = s["music"][0] if s["music"] else {}
        s["song"], s["offset"] = first.get("id"), first.get("start", 0)
    else:
        # Old projects, saved edits and queued jobs still have one song and an offset.
        if s["song"] is not None:
            media(s["song"], ("audio",))
        s["offset"] = number(s["offset"], 0, assets[s["song"]]["duration"] - 0.01 if s["song"] else 0)
    s["cue"] = number(s["cue"], 0, 1200)
    s["guide"] = bool(s["guide"] and s["song"])
    check(isinstance(s["refs"], list) and len(s["refs"]) <= 30, "Too many references.")
    for ident in s["refs"]:
        media(ident, ("audio", "video", "image"))
    check(len(set(s["refs"])) == len(s["refs"]), "Duplicate reference.")
    if "exportStyle" in raw:
        from creative import normalize as normalize_export_style
        s["exportStyle"] = normalize_export_style(raw["exportStyle"])
    if "captionStyle" in raw:
        from caption_overlay import normalize_style
        s["captionStyle"] = normalize_style(raw["captionStyle"])
    if raw.get("storyboard") is not None:
        from storyboard import normalize_draft
        s["storyboard"] = normalize_draft(raw["storyboard"], assets)
    return s


def quote(state, assets):
    prompt = state["prompt"].strip()
    check(prompt, "Describe a shot first.")
    refs = [assets[i] for i in state["refs"]]
    counts = {k: sum(a["kind"] == k for a in refs) for k in ("image", "video", "audio")}
    cut = state.get("timelineRef")
    if cut:
        check(
            cut["start"] + cut["frames"] <= round(sum(c["duration"] for c in state["shots"]) * 24),
            "The timeline reference extends past the edited composition. Adjust its range.",
        )
        counts["video"] += 1
    counts["audio"] += int(state["guide"])
    check(
        counts["image"] <= 20 and counts["video"] <= 5 and counts["audio"] <= 5,
        "Use up to 20 images, 5 videos and 5 audio references.",
    )
    videos = [a for a in refs if a["kind"] == "video"]
    if state["mode"] == "edit":
        check(videos or cut, "Add a video reference to edit.")
    if state["mode"] == "continue":
        check(state["previous"], "Select a previous video to continue.")
        check(state["previous"] not in state["refs"], "Remove the previous clip from references.")
        check(
            not re.search(r"copy (?:the )?audio from @audio\d+ as is", prompt, re.I),
            "Copying a soundtrack is unavailable in Continue. Use local export instead.",
        )
        videos.append(assets[state["previous"]])
    seconds = sum(a["duration"] for a in videos) + (cut["frames"] / 24 if cut else 0)
    check(
        all(a["duration"] >= 4 for a in videos) and seconds <= 30.001,
        "Each input video needs at least 4 seconds. Combined video input is limited to 30 seconds.",
    )
    size = sum(a["size"] for a in refs if a["kind"] == "audio")
    if state["guide"]:
        check(
            state["cue"] < sum(clip["duration"] for clip in soundtrack(state, assets)) - 0.05,
            "Song cue falls beyond the track.",
        )
        size += state["duration"] * 192000 + 256
    check(size <= 128 * 1024**2, "Combined audio references exceed 128 MiB.")
    for kind, n in re.findall(r"@(image|audio|video)(\d+)", prompt, re.I):
        check(
            kind == kind.capitalize()
            and len(n) < 4
            and n[0] != "0"
            and 1 <= int(n) <= counts[kind.lower()],
            "Check the numbering and case of @Image, @Video and @Audio tags.",
        )
    return math.ceil((state["duration"] + seconds) * 8 - 1e-7)


class Store:
    def __init__(self, root, public=None):
        self.public = (os.getenv("QBRIQ_PUBLIC") == "1") if public is None else public
        self.limit = int(os.getenv("QBRIQ_QUOTA_MB", "2048" if self.public else "20480")) * 1024**2
        if self.limit <= 0:
            raise ValueError("QBRIQ_QUOTA_MB must be positive")
        self.root = Path(root).expanduser().resolve()
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.files = self.root / "media"
        self.files.mkdir(exist_ok=True, mode=0o700)
        self.finished = self.root / "finished-exports"
        self.finished.mkdir(exist_ok=True, mode=0o700)
        with self.db() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA)
        with self.db(True) as db:
            if "cancel_requested" not in {r["name"] for r in db.execute("PRAGMA table_info(jobs)")}:
                db.execute("ALTER TABLE jobs ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0")
        self.master = self.secret("vault.key", Fernet.generate_key())
        self.vault = Fernet(self.master)
        self.cookie = self.secret("session.key", secrets.token_bytes(48))

    def secret(self, name, fresh):
        path = self.root / name
        if not path.exists():
            temp = self.root / uid()
            with os.fdopen(os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as f:
                f.write(fresh)
            try:
                os.link(temp, path)
            except FileExistsError:
                pass
            temp.unlink()
        return path.read_bytes()

    @contextmanager
    def db(self, write=False):
        conn = sqlite3.connect(self.root / "studio.sqlite", timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        try:
            with conn:
                if write:
                    conn.execute("BEGIN IMMEDIATE")
                yield conn
        finally:
            conn.close()

    def new_project(self, db, owner, name, demo=False):
        pid = uid()
        state = new_state()
        db.execute(
            "INSERT INTO projects(id,owner,name,state,updated) VALUES(?,?,?,?,?)",
            (pid, owner, name, dumps(state), time.time()),
        )
        if demo:
            items = []
            for src, label in reversed(
                list(
                    zip(
                        ["0.jpg", "1.jpg", "2.jpg", "3.jpg", "Signal.mp3"],
                        ["Still water", "Black sand", "Red wind", "First light", "Signal • 96 BPM"],
                    )
                )
            ):
                ident = uid()
                audio = src.endswith("mp3")
                file = ident + Path(src).suffix
                shutil.copyfile(BASE / "demo" / src, self.files / file)
                if not audio:
                    shutil.copyfile(BASE / "demo" / src, self.files / (ident + ".thumb.jpg"))
                info = dict(
                    id=ident,
                    file=file,
                    name=label,
                    kind="audio" if audio else "image",
                    duration=32 if audio else 0,
                    width=0 if audio else 832,
                    height=0 if audio else 468,
                    sound=audio,
                    size=(self.files / file).stat().st_size,
                    peaks=json.loads((BASE / "demo/peaks.json").read_text()) if audio else [],
                    origin="sample",
                )
                media_add(db, pid, info)
                items.insert(0, ident)
            state.update(
                song=items[-1],
                shots=[dict(id=i, start=0, duration=8) for i in items[:4]],
                prompt="A lone figure in a red jacket stands at the edge of a still lake. Slow push in as mist drifts across the mountains. Soft film grain, amber light.",
                refs=[items[0], items[2]],
                duration=8,
            )
            db.execute("UPDATE projects SET state=? WHERE id=?", (dumps(state), pid))
        record(db, pid, "Opened sample storyboard" if demo else "Created project", state)
        return pid

    def provider_key(self, db, owner, provider):
        row = db.execute("SELECT token FROM provider_keys WHERE owner=? AND provider=?", (owner,provider)).fetchone()
        return row[0] if row else None

    def used(self, db, owner):
        return db.execute(
            """SELECT coalesce(sum(json_extract(info,'$.size')),0)
            FROM media m JOIN projects p ON p.id=m.project WHERE p.owner=?""",
            (owner,),
        ).fetchone()[0]

    def finished_export(self, ident):
        check(isinstance(ident, str) and re.fullmatch(r"[0-9a-f]{32}", ident), "Invalid export ID.")
        return self.finished / (ident + ".mp4")

    def retained_size(self, ident):
        try:
            return self.finished_export(ident).stat().st_size
        except FileNotFoundError:
            return 0

    def retained_exports(self, db, owner):
        # Only files belonging to known, non-completed export jobs are recoverable.
        # Count one actual file per job, never unrelated temporary files or other users.
        rows = db.execute(
            """SELECT j.id,p.name FROM jobs j JOIN projects p ON j.project=p.id
               WHERE p.owner=? AND j.kind='export' AND j.status!='completed'""", (owner,))
        return [(row["id"], row["name"], size)
                for row in rows if (size := self.retained_size(row["id"])) > 0]

    def require_export_space(self, db, owner, state, ident=None):
        retained = [r for r in self.retained_exports(db, owner) if r[0] != ident]
        check(not retained, "An earlier finished export is awaiting download or import in project "
              + (retained[0][1] if retained else "") + ". Resolve it in Render Jobs before another export.", 409)
        # CRF output is content-dependent. Estimate generously without forcing a bitrate cap.
        # Include all video parts, the final mux and intermediate PCM/audio, plus headroom.
        seconds = state["exportRange"]["frames"] / 24 if state.get("exportRange") else sum(s["duration"] for s in state["shots"])
        style = state.get("exportStyle") or {}
        per_second = 2_000_000 if style.get("resolution") == "1080p" or style.get("preset") == "redline" else 1_250_000
        estimate = math.ceil(seconds * per_second) + 16 * 1024**2
        # Whole-cut compositing keeps normalized source parts plus a separate video-only output.
        from creative import continuous
        from metal_fx import post_enabled
        scratch = (int(post_enabled(style)) + (3 if continuous(style) or (style.get("preset") == "datamosh" and state.get("captionStyle", {}).get("burnIn")) else 2)) * estimate + math.ceil(seconds * 4 * 192000) + 64 * 1024**2
        try:
            self.require_space(db, owner, estimate)
            self.require_disk(scratch)
        except Problem as exc:
            raise Problem(f"Export not started. Estimated MP4: {storage_size(estimate)}; "
                          f"working space: {storage_size(scratch)}. {exc}", exc.status) from exc
        return estimate, scratch

    def storage(self, db, owner):
        used = self.used(db, owner)
        free = shutil.disk_usage(self.root).free
        return dict(used=used, limit=self.limit, retained=sum(r[2] for r in self.retained_exports(db, owner)),
                    diskLow=free <= DISK_RESERVE,
                    diskReserve=DISK_RESERVE, **({} if self.public else {"diskFree": free}))

    def require_disk(self, extra=0):
        free = shutil.disk_usage(self.root).free
        detail = "" if self.public else f" ({storage_size(free)} available on the data volume)"
        check(free > DISK_RESERVE + extra,
              "Physical disk space is too low" + detail + ". Free disk space before importing or rendering.", 503)

    def require_space(self, db, owner, additional=None):
        used = self.used(db, owner)
        allowed = used < self.limit if additional is None else used + additional <= self.limit
        detail = "" if additional is None else f" Requested: {storage_size(additional)}."
        remedy = " Contact the operator for additional storage." if self.public else " Increase QBRIQ_QUOTA_MB if disk space permits."
        check(allowed, f"Workspace media quota exceeded: {storage_size(used)} used of {storage_size(self.limit)}."
              + detail + remedy, 413)
        self.require_disk()

    @contextmanager
    def copy_media(self, assets):
        """Copy immutable sources outside SQLite's write lock. Keep files only after commit."""
        ids = {ident: uid() for ident in assets}
        with ExitStack() as rollback:
            for ident, asset in assets.items():
                extension = Path(asset["file"]).suffix
                check(
                    re.fullmatch(r"[0-9a-f]{32}", ident)
                    and asset["file"] == ident + extension
                    and extension in (".jpg", ".mp4", ".mp3", ".wav"),
                    "Invalid media filename. The copy was cancelled.",
                    409,
                )
                suffixes = [extension] if asset["kind"] == "audio" else [extension, ".thumb.jpg"]
                for suffix in suffixes:
                    src = self.files / (ident + suffix)
                    dst = self.files / (ids[ident] + suffix)
                    check(
                        src.is_file() and not src.is_symlink(),
                        "Missing media or thumbnail for “" + asset["name"] + "”. Copy cancelled.",
                        409,
                    )
                    with src.open("rb") as reader, dst.open("xb") as writer:
                        rollback.callback(dst.unlink, missing_ok=True)
                        shutil.copyfileobj(reader, writer, length=1024 * 1024)
                    if suffix == extension:
                        check(dst.stat().st_size == asset["size"], "Incomplete media. Copy cancelled.", 409)
            yield ids
            rollback.pop_all()
