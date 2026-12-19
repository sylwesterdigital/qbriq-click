"""Project duplication, file isolation and rollback. All fixtures are temporary."""

import errno
import json
import shutil
import tempfile
import time
import unittest
from unittest.mock import patch

import media
import model
import studio
import worker


class CloneTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = studio.create_app(tmp.name, False)
        self.app.testing = True
        self.store = self.app.store
        self.c = self.app.test_client()
        self.c.environ_base["HTTP_X_QBRIQ"] = "studio"
        self.pid = self.projects()[0]["id"]
        self.url = "/api/projects/" + self.pid
        self.original = self.c.get(self.url).json
        deny = patch("requests.request", side_effect=AssertionError("Unexpected external request"))
        deny.start()
        self.addCleanup(deny.stop)

    def projects(self):
        return self.c.get("/api/projects").json["items"]

    def duplicate(self, name="New cut", revision=0):
        return self.c.post(self.url + "/clone", json={"name": name, "revision": revision})

    def test_independent_files_history_and_delete(self):
        used = self.c.get("/api/me").json["used"]
        details = self.c.get(self.url + "/clone").json
        self.assertEqual(details["size"], used)
        self.assertEqual(details["suggested"], "Red Signal (copy)")
        result = self.duplicate(details["suggested"])
        self.assertEqual(result.status_code, 201, result.json)
        url = "/api/projects/" + result.json["id"]
        other = self.c.get(url).json
        self.assertEqual(self.c.get(self.url + "/clone").json["suggested"], "Red Signal (copy 2)")
        self.assertEqual(self.c.get("/api/me").json["used"], 2 * used)
        self.assertEqual(other["revision"], 0)
        self.assertEqual(len(other["assets"]), len(self.original["assets"]))
        for old, new in zip(self.original["assets"], other["assets"]):
            self.assertEqual(old["name"], new["name"])
            self.assertNotEqual(old["id"], new["id"])
            first, second = self.store.files / old["file"], self.store.files / new["file"]
            self.assertNotEqual(first, second)
            self.assertFalse(first.samefile(second))
            self.assertEqual(first.read_bytes(), second.read_bytes())
            if old["kind"] != "audio":
                with self.c.get("/api/media/" + new["id"] + "?thumb") as r:
                    self.assertEqual(r.status_code, 200)
        events = self.c.get(url + "/history").json["items"]
        self.assertEqual(len(events), 2)
        snapshot = self.c.get(url + "/history/" + str(events[-1]["id"])).json["state"]
        self.assertEqual(snapshot, other["state"])
        self.assertNotEqual(snapshot["song"], self.original["state"]["song"])
        snapshot.update(prompt="An independent edit", shots=[])
        self.assertEqual(self.c.put(url, json=dict(revision=0, state=snapshot)).status_code, 200)
        self.assertEqual(self.c.get(self.url).json, self.original)
        self.assertEqual(self.c.delete(url, json={"name": other["name"]}).status_code, 200)
        self.assertEqual(self.c.get("/api/me").json["used"], used)
        self.assertEqual(self.c.get(self.url).json, self.original)
        for item in self.original["assets"]:
            self.assertTrue((self.store.files / item["file"]).exists())

    def test_rendered_and_derived_media_after_source_deleted(self):
        folder = self.store.files
        video = folder / "source.mp4"
        media.ff(
            "-f", "lavfi", "-i", "color=blue:s=160x90:r=24:d=4",
            "-f", "lavfi", "-i", "sine=frequency=400:duration=4",
            *media.CODEC, *media.AAC, video,
        )
        item = media.ingest(video, "video", folder, model.uid(), "16:9", native=True)
        item.update(name="Muse result", origin="muse")
        with self.store.db(True) as db:
            model.media_add(db, self.pid, item)
        ident = item["id"]
        sound = self.c.post(self.url + "/extract-audio", json={"id": ident}).json
        still = self.c.post(
            self.url + "/extract", json=dict(id=ident, operation="freeze", start=0.25)
        ).json
        reverse = self.c.post(
            self.url + "/extract", json=dict(id=ident, operation="reverse", start=1, duration=1)
        ).json
        state = self.original["state"]
        state.update(
            mode="continue", previous=ident, refs=[still["id"], sound["id"]],
            prompt="Keep @Image1 and @Audio1 · literal " + ident,
            music=[dict(id=sound["id"], start=1.5, duration=1, speed=0.5)],
            shots=[dict(id=ident, start=1.75, duration=0.5, speed=2),
                   dict(id=reverse["id"], start=0.25, duration=0.5)],
            guide=True, cue=0.25, ratio="4:3", duration=6,
        )
        self.assertEqual(self.c.put(self.url, json=dict(revision=0, state=state)).status_code, 200)
        now = time.time()
        with self.store.db(True) as db:
            for status in ("completed", "failed", "queued"):
                db.execute(
                    """INSERT INTO jobs(id,project,kind,status,state,price,remote,output,message,
                    created,updated,due,files) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (model.uid(), self.pid, "muse", status, model.dumps(state), 80, "video_demo",
                     ident if status == "completed" else None, status, now, now, now, '["file-demo"]'),
                )
        self.assertTrue(self.c.get(self.url + "/clone").json["running"])
        result = self.duplicate(revision=1)
        self.assertEqual(result.status_code, 201, result.json)
        pid = result.json["id"]
        url = "/api/projects/" + pid
        other = self.c.get(url).json
        self.assertEqual({j["status"] for j in other["jobs"]}, {"completed", "failed"})
        self.assertEqual(len(self.c.get(self.url).json["jobs"]), 3)
        s = other["state"]
        assets = {x["id"]: x for x in other["assets"]}
        self.assertEqual(s["prompt"], state["prompt"])
        self.assertEqual((s["duration"], s["ratio"], s["cue"], s["guide"]), (6, "4:3", 0.25, True))
        self.assertEqual(s["music"][0], dict(id=s["song"], start=1.5, duration=1, speed=0.5))
        self.assertEqual(s["offset"], 1.5)
        clip = s["previous"]
        self.assertNotEqual(clip, ident)
        self.assertEqual(s["shots"][0], dict(id=clip, start=1.75, duration=0.5, speed=2))
        self.assertEqual(assets[s["refs"][0]]["frameOf"], clip)
        self.assertEqual(assets[s["refs"][1]]["audioOf"], clip)
        self.assertEqual(assets[s["shots"][1]["id"]]["reverseOf"], clip)
        self.assertEqual(assets[s["song"]]["peaks"], sound["peaks"])
        self.assertEqual(next(j["output"] for j in other["jobs"] if j["status"] == "completed"), clip)
        with self.store.db(True) as db:
            for j in db.execute("SELECT * FROM jobs WHERE project=?", (pid,)):
                self.assertEqual(j["files"], "[]")
                self.assertEqual(json.loads(j["state"])["previous"], clip)
            db.execute("UPDATE jobs SET status='failed' WHERE status='queued' AND project=?", (self.pid,))
        self.assertEqual(self.c.delete(self.url, json={"name": self.original["name"]}).status_code, 200)
        with self.c.get("/api/media/" + clip, headers={"Range": "bytes=0-64"}) as r:
            self.assertEqual(r.status_code, 206)
        w = worker.Worker(self.store)
        self.assertFalse(w.step())
        r = self.c.post(url + "/jobs", json={"kind": "export", "id": model.uid(), "revision": 0})
        self.assertEqual(r.status_code, 202, r.json)
        self.assertTrue(w.step())
        self.assertEqual(self.c.get(url + "/jobs").json["items"][0]["status"], "completed")

    def test_owner_revision_and_capacity(self):
        other = self.app.test_client()
        self.assertEqual(other.post(self.url + "/clone", json={}).status_code, 403)
        other.environ_base["HTTP_X_QBRIQ"] = "studio"
        other.post("/api/auth/register", json={"login": "someone", "password": "not-a-real-key"})
        self.assertEqual(other.get(self.url + "/clone").status_code, 404)
        self.assertEqual(other.post(self.url + "/clone", json=dict(name="Else", revision=0)).status_code, 404)
        for name in (" ", "x" * 91):
            self.assertEqual(self.duplicate(name).status_code, 400)
        self.assertEqual(self.duplicate(revision=1).status_code, 409)
        with patch.object(self.store, "limit", self.c.get("/api/me").json["used"]):
            self.assertEqual(self.duplicate().status_code, 413)
        with patch("model.shutil.disk_usage") as usage:
            usage.return_value.free = 0
            self.assertEqual(self.duplicate().status_code, 503)
        self.assertEqual(len(self.projects()), 1)
        self.assertEqual(self.c.get(self.url).json, self.original)

    def test_abort_and_clean_up_partial_files(self):
        files = set(self.store.files.iterdir())
        copy = shutil.copyfileobj

        def disk_full(src, dst, **kwargs):
            if dst.name.endswith(".thumb.jpg"):
                raise OSError(errno.ENOSPC, "full")
            copy(src, dst, **kwargs)

        with patch("model.shutil.copyfileobj", side_effect=disk_full):
            self.assertEqual(self.duplicate().status_code, 507)
        self.assertEqual(set(self.store.files.iterdir()), files)
        with patch("model.record", side_effect=model.Problem("Simulated database failure", 409)):
            self.assertEqual(self.duplicate().status_code, 409)
        self.assertEqual(set(self.store.files.iterdir()), files)
        thumb = next(self.store.files.glob("*.thumb.jpg"))
        thumb.unlink()
        self.assertEqual(self.duplicate().status_code, 409)
        self.assertEqual(set(self.store.files.iterdir()), files - {thumb})
        self.assertEqual(len(self.projects()), 1)
        self.assertEqual(self.c.get(self.url).json, self.original)

    def test_new_edit_during_copy_cancels_without_touching_source(self):
        files = set(self.store.files.iterdir())
        copy = shutil.copyfileobj
        changed = False

        def concurrent_save(src, dst, **kwargs):
            nonlocal changed
            if not changed:
                changed = True
                state = dict(self.original["state"], prompt="Other tab's edit")
                r = self.c.put(self.url, json=dict(state=state, revision=0))
                self.assertEqual(r.status_code, 200)
            copy(src, dst, **kwargs)

        with patch("model.shutil.copyfileobj", side_effect=concurrent_save):
            self.assertEqual(self.duplicate().status_code, 409)
        self.assertEqual(set(self.store.files.iterdir()), files)
        self.assertEqual(len(self.projects()), 1)
        self.assertEqual(self.c.get(self.url).json["state"]["prompt"], "Other tab's edit")
