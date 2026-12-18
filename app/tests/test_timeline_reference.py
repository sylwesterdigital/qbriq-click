"""Offline checks for direct composition references and the submitted snapshot."""
import json
import struct
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import media
import model
import studio
import worker


class TimelineReferenceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.app = studio.create_app(temp.name, False)
        self.store = self.app.store
        self.c = self.app.test_client()
        self.c.environ_base["HTTP_X_QBRIQ"] = "studio"
        self.pid = self.c.get("/api/projects").json["items"][0]["id"]
        self.url = "/api/projects/" + self.pid
        self.project = self.c.get(self.url).json
        self.assets = {a["id"]: a for a in self.project["assets"]}
        self.state = self.project["state"]
        self.state.update(mode="edit", refs=[], prompt="Transform @Video1", duration=4,
                          timelineRef={"start": 24, "frames": 120})
        network = patch("requests.request", side_effect=AssertionError("Unexpected network"))
        network.start()
        self.addCleanup(network.stop)

    def test_quote_range_and_limits(self):
        state = model.normalize(self.state, self.assets)
        self.assertEqual(model.quote(state, self.assets), 72)
        self.assertEqual(state["timelineRef"], {"start": 24, "frames": 120})
        self.assertEqual(model.quote(dict(state, duration=10), self.assets), 120)
        for cut in ({"start": -1, "frames": 120}, {"start": 0, "frames": 95},
                    {"start": 0, "frames": 721}, {"start": 0.5, "frames": 120}, "bad"):
            with self.assertRaises(model.Problem):
                model.normalize(dict(state, timelineRef=cut), self.assets)
        # Saved edits can shorten the timeline, but submission must stop.
        shortened = model.normalize(dict(state, shots=[]), self.assets)
        with self.assertRaises(model.Problem):
            model.quote(shortened, self.assets)
        extra = dict(self.assets, v={"kind": "video", "duration": 26})
        with self.assertRaises(model.Problem):
            model.quote(dict(state, refs=["v"]), extra)
        with self.assertRaises(model.Problem):
            model.quote(dict(state, prompt="@Video2"), self.assets)

    def test_direct_reference_actual_render_and_snapshot(self):
        folder = self.store.files
        ids = []
        for colour, frequency in (("red", 400), ("blue", 800)):
            with tempfile.TemporaryDirectory(dir=self.store.root) as tmp:
                path = Path(tmp) / "video.mp4"
                media.ff("-f", "lavfi", "-i", f"color={colour}:s=160x90:r=24:d=8",
                         "-f", "lavfi", "-i", f"sine=frequency={frequency}:duration=8",
                         *media.CODEC, *media.AAC, path)
                a = media.ingest(path, "video", folder, model.uid(), "16:9", native=True)
            a.update(name=colour, origin="test")
            with self.store.db(True) as db:
                model.media_add(db, self.pid, a)
            ids.append(a["id"])
        response = self.c.post(self.url + "/extract-audio", json={"id": ids[1]})
        self.assertEqual(response.status_code, 201, response.json)
        audio = response.json
        self.state.update(shots=[
            {"id": ids[0], "start": 1, "duration": 4, "speed": 0.5},
            {"id": ids[1], "start": 0, "duration": 4, "speed": 2},
        ], music=[{"id": audio["id"], "start": 0.5, "duration": 7}],
            timelineRef={"start": 48, "frames": 120}, ratio="16:9")
        r = self.c.put(self.url, json={"state": self.state, "revision": 0})
        self.assertEqual(r.status_code, 200, r.json)
        self.c.put("/api/key", json={"token": "mock-only-key-for-offline-testing"})
        job = self.c.post(self.url + "/jobs", json={"kind": "muse", "id": model.uid(),
                                                   "revision": 1, "cents": 72})
        self.assertEqual(job.status_code, 202, job.json)
        # Editing after submission cannot change the prepared reference.
        changed = dict(self.state, shots=list(reversed(self.state["shots"])))
        r = self.c.put(self.url, json={"state": changed, "revision": 1})
        self.assertEqual(r.status_code, 200, r.json)
        calls = []
        outer = self
        files = set(folder.iterdir())

        class Fake:
            def __init__(self, token):
                pass

            def upload(self, path):
                outer.assertEqual(path.name, "timeline-reference.mp4")
                media.validate_muse_frames(path, 120)
                video, audio, length = media.probe(path)
                outer.assertTrue(video and audio)
                outer.assertAlmostEqual(length, 5, places=2)
                for sec, channel in ((0.5, 0), (3.5, 2)):
                    pixel = media.ff("-ss", sec, "-i", path, "-an", "-frames:v", 1,
                                     "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1")
                    outer.assertGreater(pixel[channel], 180)
                    outer.assertLess(pixel[2-channel], 70)
                # The soundtrack is 800 Hz throughout, including over the red shot.
                pcm = media.ff("-ss", 0.5, "-i", path, "-t", 0.2, "-vn", "-ac", 1,
                               "-ar", 16000, "-f", "s16le", "pipe:1")
                samples = struct.unpack("<" + "h" * (len(pcm)//2), pcm)
                crossings = sum(a <= 0 < b for a,b in zip(samples,samples[1:]))
                outer.assertTrue(150 <= crossings <= 170, crossings)
                calls.append("upload")
                return "file-timeline"

            def submit(self, payload):
                outer.assertEqual(payload["duration"], 4)
                outer.assertEqual(payload["reference_videos"], [{"file_id": "file-timeline"}])
                outer.assertEqual(payload["prompt"], "Transform @Video1")
                calls.append("submit")
                return {"id": "video-timeline", "status": "queued"}

        self.assertTrue(worker.Worker(self.store, Fake).step())
        self.assertEqual(calls, ["upload", "submit"])
        self.assertEqual(self.c.get(self.url + "/jobs").json["items"][0]["status"], "queued")
        self.assertEqual(set(folder.iterdir()), files)
        # Failed/submitted state and temporary sources are isolated from saved media.
        with self.store.db() as db:
            saved = json.loads(db.execute("SELECT state FROM jobs WHERE project=?", (self.pid,)).fetchone()[0])
        self.assertEqual(saved["timelineRef"], {"start": 48, "frames": 120})
        self.assertEqual(saved["shots"][0]["id"], ids[0])

    def test_reference_order_and_duplicate_project(self):
        # The virtual timeline is always @Video1. Existing media follow it.
        image = next(a for a in self.assets.values() if a["kind"] == "image")
        video = {"kind": "video", "file": "other.mp4", "duration": 4}
        state = dict(self.state, refs=[image["id"], "other"], prompt="@Video1 @Video2 @Image1")
        assets = dict(self.assets, other=video)
        self.assertEqual(model.quote(state, assets), 104)
        with tempfile.TemporaryDirectory(dir=self.store.root) as tmp, patch(
            "media.render"
        ), patch("media.validate_muse_frames"), patch("media.prepare_muse_video"):
            obj = worker.payload(state, assets, self.store.files, "owner",
                                 lambda path: path.name, Path(tmp))
        self.assertEqual(obj["reference_videos"][0], {"file_id": "timeline-reference.mp4"})
        self.assertTrue(obj["reference_videos"][1]["file_id"].startswith("muse-ref-"))
        self.assertEqual(obj["reference_images"], [{"file_id": image["file"]}])
        r = self.c.put(self.url, json={"state": self.state, "revision": 0})
        self.assertEqual(r.status_code, 200, r.json)
        new = self.c.post(self.url + "/clone", json={"name": "New timeline", "revision": 1})
        self.assertEqual(new.status_code, 201, new.json)
        copy = self.c.get("/api/projects/" + new.json["id"]).json
        self.assertEqual(copy["state"]["timelineRef"], self.state["timelineRef"])
        copied_assets = {a["id"]: a for a in copy["assets"]}
        self.assertEqual(model.quote(copy["state"], copied_assets), 72)

    def test_prepare_failure_never_uploads_or_submits(self):
        self.state["timelineRef"] = {"start": 0, "frames": 96}
        calls = []
        with tempfile.TemporaryDirectory(dir=self.store.root) as tmp, patch(
            "media.render", side_effect=media.MediaError("test render failure")
        ):
            with self.assertRaises(media.MediaError):
                worker.payload(self.state, self.assets, self.store.files, "owner",
                               lambda path: calls.append(path), Path(tmp))
        self.assertEqual(calls, [])
