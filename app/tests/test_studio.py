"""Offline regression suite. No real token or remote requests."""

import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import time
import unittest
from unittest.mock import patch

import media
import model
import requests
import studio
import worker


class StudioTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = studio.create_app(tmp.name, False)
        self.app.testing = True
        self.store = self.app.store
        self.c = self.app.test_client()
        self.c.environ_base["HTTP_X_QBRIQ"] = "studio"
        self.pid = self.c.get("/api/projects").json["items"][0]["id"]
        self.url = "/api/projects/" + self.pid
        self.project = self.c.get(self.url).json
        self.state = self.project["state"]
        self.key = "mock-api-key-local-only"
        p = patch("requests.request", side_effect=AssertionError("network access in offline test"))
        p.start()
        self.addCleanup(p.stop)

    def test_artwork_search_route_and_signed_import(self):
        item = dict(title="Art", creator="Artist", license="CC0", license_url="https://creativecommons.org/publicdomain/zero/1.0/", source="https://www.artic.edu/artworks/1", image="https://www.artic.edu/a.jpg", repository="Art Institute of Chicago")
        with patch("artwork.search", return_value=([item.copy()], [])) as search:
            response = self.c.post(self.url + "/artwork/search", json={"query":"Dlaczego?", "llm":False})
            self.assertEqual(response.status_code, 200)
            search.assert_called_once_with("Dlaczego?")
        token = response.json["items"][0]["token"]
        with patch("artwork.download", side_effect=model.Problem("Test download reached")) as download:
            response = self.c.post(self.url + "/artwork/import", json={"token":token})
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.json["error"], "Test download reached")
            download.assert_called_once()

    def test_website_crawl_signed_preview_and_import_dispatch(self):
        item=dict(title="Woodland",creator="",license="CC0",source="https://example.org/gallery",
                  image="https://example.org/tree.jpg",download_url="https://example.org/tree.jpg",
                  repository="Website",transport="website",kind="image",relevance=5)
        with patch("website_artwork.search",return_value=([item.copy()],[],2)) as crawl:
            r=self.c.post(self.url+"/artwork/search",json={"query":"forest","source":"website","website":"https://example.org/gallery","kind":"image"})
            self.assertEqual(r.status_code,200)
            self.assertIn("Indexed 2",r.json["hint"])
            crawl.assert_called_once_with("https://example.org/gallery","forest",False,"image",False)
        token=r.json["items"][0]["token"]
        with patch("website_artwork.thumbnail",return_value=(b"thumb","image/jpeg")) as preview:
            self.assertEqual(self.c.post(self.url+"/artwork/preview",json={"token":token}).data,b"thumb")
            preview.assert_called_once()
        with patch("website_artwork.download",side_effect=model.Problem("Website download reached")) as download:
            r=self.c.post(self.url+"/artwork/import",json={"token":token})
            self.assertEqual(r.json["error"],"Website download reached")
            download.assert_called_once()

    def test_artwork_vocals_context_and_connection_probe(self):
        url=self.url+"/artwork/search"
        lyric="Marrriiiiiinnnnnnaaaaaaaa nananananaaaaa"
        with patch("artwork.search",return_value=([],[])) as search:
            r=self.c.post(url,json={"query":lyric,"context":[],"source":"openverse"})
            self.assertEqual(r.status_code,200)
            self.assertTrue(r.json["skipped"])
            search.assert_not_called()
            r=self.c.post(url,json={"query":lyric,"context":["Gdzie jest nóż?"],"source":"openverse"})
            self.assertEqual(r.status_code,200)
            self.assertEqual(r.json["query"],"knife")
            search.assert_called_once_with("Gdzie jest nóż?","openverse")
        with patch("artwork.search",return_value=([],["openverse: HTTP 403"])) as search:
            r=self.c.post(url,json={"query":lyric,"probe":True,"source":"openverse"})
            self.assertEqual(r.status_code,200)
            search.assert_called_once_with("forest","openverse")
            self.assertTrue(r.json["unavailable"])
            self.assertEqual(r.json["sourceStatus"],[{"id":"openverse","error":"openverse: HTTP 403"}])

    def test_browser_artwork_full_import_no_server_network(self):
        base=self.url+"/artwork"
        with patch("artwork.search",side_effect=AssertionError("browser mode must not search from server")):
            r=self.c.post(base+"/search",json={"query":"forest","source":"commons","transport":"browser"})
        self.assertEqual(r.status_code,200)
        plan=r.json
        self.assertEqual(plan["transport"],"browser")
        self.assertIn("origin=%2A",plan["requests"][0]["variants"][0]["url"])
        record={"title":"File:Forest.jpg","imageinfo":[{"mime":"image/jpeg","url":"https://upload.wikimedia.org/forest.jpg",
                "descriptionurl":"https://commons.wikimedia.org/wiki/File:Forest.jpg",
                "extmetadata":{"LicenseShortName":{"value":"CC0"}}}]}
        payload={"planToken":plan["planToken"],"source":"commons","query":"forest","payload":{"query":{"pages":[record]}}}
        with patch("artwork.get",side_effect=AssertionError("browser results must not fetch from server")):
            r=self.c.post(base+"/browser-results",json=payload)
            self.assertEqual(r.status_code,200)
            self.assertEqual(len(r.json["items"]),1)
            token=r.json["items"][0]["token"]
            bad=self.c.post(base+"/browser-results",json={**payload,"source":"chicago"})
            self.assertEqual(bad.status_code,400)
        content=(Path(model.BASE)/"demo/0.jpg").read_bytes()
        def upload(url):
            return self.c.post(base+"/import",data={"token":token,"downloadedUrl":url,
                "file":(io.BytesIO(content),"forest.jpg","image/jpeg")},content_type="multipart/form-data")
        with patch("artwork.download",side_effect=AssertionError("browser upload must not fetch from server")):
            self.assertEqual(self.c.post(base+"/import",json={"token":token}).status_code,400)
            self.assertEqual(upload("https://private.example/a.jpg").status_code,400)
            first=upload("https://upload.wikimedia.org/forest.jpg")
            self.assertEqual(first.status_code,201,first.get_data(as_text=True))
            self.assertTrue(first.json["attribution"]["importedFrom"]["browserTransfer"])
            self.assertEqual(first.json["attribution"]["metadataVerification"],"browser-provided")
            second=upload("https://upload.wikimedia.org/forest.jpg")
            self.assertEqual(second.status_code,200)
            self.assertEqual(second.json["id"],first.json["id"])
        csp=self.c.get("/").headers["Content-Security-Policy"]
        self.assertIn("connect-src 'self'",csp)
        self.assertIn("https://commons.wikimedia.org",csp)
        self.assertIn("/static/artwork-browser.js",self.c.get("/").get_data(as_text=True))

    def test_artwork_preview_is_authenticated_and_scoped(self):
        item=dict(title="Art",creator="Artist",license="CC0",source="https://www.artic.edu/artworks/1",
                  image="https://www.artic.edu/a.jpg",repository="Art Institute of Chicago")
        with patch("artwork.search",return_value=([item.copy()],[])):
            token=self.c.post(self.url+"/artwork/search",json={"query":"art"}).json["items"][0]["token"]
        preview=self.url+"/artwork/preview"
        jpeg=b"\xff\xd8\xffpreview"
        with patch("artwork.thumbnail",return_value=(jpeg,"image/jpeg")) as fetch:
            r=self.c.post(preview,json={"token":token})
            self.assertEqual(r.status_code,200)
            self.assertEqual(r.mimetype,"image/jpeg")
            self.assertEqual(r.data,jpeg)
            self.assertEqual(r.headers["Cache-Control"],"private, no-store")
            self.assertEqual(self.c.post(preview,json={"token":"invalid"}).status_code,400)
            fetch.assert_called_once()
        # Browser-issued tickets cannot be used as Studio server proxy requests.
        from itsdangerous import URLSafeTimedSerializer
        signer=URLSafeTimedSerializer(self.store.cookie,salt="artwork-v1")
        owner,pid,record=signer.loads(token)
        browser=signer.dumps([owner,pid,dict(record,transport="browser")])
        with patch("artwork.thumbnail",side_effect=AssertionError("server fetch")):
            self.assertEqual(self.c.post(preview,json={"token":browser}).status_code,400)
            foreign=signer.dumps([owner,"other-project",record])
            self.assertEqual(self.c.post(preview,json={"token":foreign}).status_code,403)

    def test_artwork_reuses_existing_asset(self):
        item = dict(title="Art", creator="Artist", license="CC0", source="https://www.artic.edu/artworks/1", image="https://www.artic.edu/a.jpg", repository="Art Institute of Chicago")
        with patch("artwork.search", return_value=([item.copy()], [])):
            token=self.c.post(self.url+"/artwork/search",json={"query":"art"}).json["items"][0]["token"]
        def download(item,path):
            shutil.copyfile(Path(model.BASE)/"demo/0.jpg",path)
        with patch("artwork.download",side_effect=download) as fetch:
            first=self.c.post(self.url+"/artwork/import",json={"token":token})
            second=self.c.post(self.url+"/artwork/import",json={"token":token})
            self.assertEqual(first.status_code,201)
            self.assertEqual(second.status_code,200)
            self.assertEqual(first.json["id"],second.json["id"])
            fetch.assert_called_once()

    def test_version_badge_matches_backend(self):
        response = self.c.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn(f'class="appVersion">v{model.VERSION}</small>', response.get_data(as_text=True))
        self.assertIn(f'/static/studio.js?v={model.VERSION}', response.get_data(as_text=True))
        self.assertTrue(response.cache_control.no_store)
        self.assertEqual(self.c.get("/api/health").json["version"], model.VERSION)

    def test_upload_progress_unknown(self):
        response = self.c.get(self.url + "/media-progress/" + "a" * 32)
        self.assertEqual(response.status_code, 200)
        self.assertIn("Waiting", response.json["stage"])

    def test_about_release(self):
        response = self.c.get("/api/about")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["version"], model.VERSION)
        self.assertIn("## v" + model.VERSION + "\n", response.json["changelog"])
        self.assertIn("3D and motion performance", response.json["about"])
        self.assertIn("Documentation and verification boundaries", response.json["about"])
        self.assertIn("Temporal XOR", response.json["about"])
        self.assertGreater(len(response.json["about"]), 12000)

    def test_stage_inherits_account(self):
        first = self.c.get('/stage/api/bootstrap').json
        self.assertEqual(first['user']['username'], self.c.get('/api/me').json['user'])
        headers = {'X-CSRF-Token': first['csrf']}
        self.assertEqual(self.c.put('/stage/api/settings', json={'strength': .2}, headers=headers).status_code, 200)
        self.assertEqual(self.c.post('/stage/api/register', json={}, headers=headers).status_code, 403)
        self.c.post('/api/logout')
        self.assertEqual(self.c.get('/stage/api/bootstrap').status_code, 401)
        self.assertEqual(self.c.post('/api/auth/register', json={'login':'stage-other','password':'test-password-0'}).status_code, 200)
        second = self.c.get('/stage/api/bootstrap').json
        self.assertNotEqual(first['user']['id'], second['user']['id'])
        self.assertEqual(second['settings']['strength'], 1)
        self.assertEqual(self.c.put('/stage/api/settings', json={'strength': .3}, headers=headers).status_code, 403)

    def test_accounts_and_ownership(self):
        other = self.app.test_client()
        self.assertEqual(other.post("/api/projects", json={"name": "evil"}).status_code, 403)
        other.environ_base["HTTP_X_QBRIQ"] = "studio"
        cred = dict(login="another", password="test-password-0")
        self.assertEqual(other.post("/api/auth/register", json=cred).status_code, 200)
        self.assertEqual(other.get(self.url).status_code, 404)
        self.assertEqual(other.get(self.url + "/history").status_code, 404)
        self.assertEqual(other.get("/api/media/" + self.state["song"]).status_code, 404)
        self.assertEqual(other.delete(self.url, json={"name": "Red Signal"}).status_code, 404)
        foreign = other.get("/api/projects").json["items"][0]["id"]
        self.assertEqual(
            other.put(
                "/api/projects/" + foreign, json={"state": self.state, "revision": 0}
            ).status_code,
            400,
        )
        other.post("/api/logout")
        self.assertEqual(other.get("/api/projects").status_code, 401)
        self.assertEqual(other.post("/api/auth/login", json=cred).status_code, 200)

    def test_production_requires_auth(self):
        app = studio.create_app(self.store.root, True)
        c = app.test_client()
        self.assertEqual(c.get("/api/projects", base_url="https://qbriq.click").status_code, 401)
        self.assertEqual(c.get("/api/health", base_url="https://qbriq.click").status_code, 200)
        self.assertEqual(c.get("/api/health", base_url="https://example.com").status_code, 400)
        r = c.post(
            "/api/auth/register",
            base_url="https://qbriq.click",
            headers={"X-Qbriq": "studio", "Origin": "https://qbriq.click"},
            json={"login": "skytri", "password": "long-test-pass"},
        )
        self.assertEqual(r.status_code, 200)
        self.assertIn("Secure", r.headers["Set-Cookie"])
        self.assertEqual(c.get("/api/me", base_url="https://qbriq.click").json["user"], "skytri")

    def test_history_and_conflict(self):
        self.state["prompt"] = "Wide landscape"
        self.save()
        self.assertEqual(
            self.c.put(self.url, json={"state": self.state, "revision": 0}).status_code, 409
        )
        events = self.c.get(self.url + "/history").json["items"]
        self.assertEqual(events[0]["prompt"], "Wide landscape")
        self.assertEqual(
            self.c.get(self.url + "/history/" + str(events[0]["id"])).json["state"], self.state
        )
        with self.c.get(
            "/api/media/" + self.state["song"], headers={"Range": "bytes=0-49"}
        ) as response:
            self.assertEqual(response.status_code, 206)

    def test_bad_media(self):
        for filename in ["script.html", "bad.jpg", "bad.mov"]:
            response = self.c.post(
                self.url + "/media", data={"file": (io.BytesIO(b"bad input"), filename)}
            )
            self.assertIn(response.status_code, [400, 422])

    def test_muse_limits(self):
        data = {a["id"]: a for a in self.project["assets"]}
        self.assertEqual(model.quote(self.state, data), 64)
        self.state.update(prompt="@image1")
        with self.assertRaises(model.Problem):
            model.quote(self.state, data)
        self.state.update(prompt="@Image3")
        with self.assertRaises(model.Problem):
            model.quote(self.state, data)
        self.state.update(prompt="Next", mode="continue")
        with self.assertRaises(model.Problem):
            model.quote(self.state, data)
        data["v"] = {"kind": "video", "duration": 4}
        self.state["previous"] = "v"
        self.assertEqual(model.quote(self.state, data), 96)
        for n in [3.9, 30.1]:
            data["v"]["duration"] = n
            with self.assertRaises(model.Problem):
                model.quote(self.state, data)
        self.state.update(duration=31)
        with self.assertRaises(model.Problem):
            model.normalize(self.state, data)

    def test_video_reference_fields(self):
        obj = self.state
        assets = {v["id"]: v for v in self.project["assets"]}
        assets["test"] = {
            "kind": "video",
            "file": "example.mp4",
            "width": 1280,
            "height": 720,
            "duration": 5,
        }
        obj.update(previous="test", mode="continue")
        with patch("media.prepare_muse_video", return_value=self.store.files / "example.mp4") as prep:
            params = worker.payload(
                obj, assets, self.store.files, "user", lambda f: "file-1", self.store.root
            )
            self.assertEqual(prep.call_count, 1)
            self.assertEqual(prep.call_args.args[0], self.store.files / "example.mp4")
            self.assertTrue(prep.call_args.args[2].name.startswith("muse-ref-"))
        self.assertEqual(params["previous_video"], dict(file_id="file-1"))
        obj.update(mode="edit", refs=["test"])
        with patch("media.prepare_muse_video", return_value=self.store.files / "example.mp4") as prep:
            params = worker.payload(
                obj, assets, self.store.files, "user", lambda f: "file-2", self.store.root
            )
            self.assertEqual(prep.call_count, 1)
        self.assertNotIn("previous_video", params)
        self.assertEqual(params["reference_videos"], [{"file_id": "file-2"}])

    def save(self):
        res = self.c.put(self.url, json={"state": self.state, "revision": 0})
        self.assertEqual(res.status_code, 200, res.json)

    def enqueue(self, kind="muse", rev=0, price=64):
        return self.c.post(
            self.url + "/jobs", json={"id": model.uid(), "kind": kind, "revision": rev, "cents": price}
        )

    def job(self):
        return self.c.get(self.url + "/jobs").json["items"][0]

    def set_key(self):
        self.c.put("/api/key", json={"token": self.key})
        with self.store.db() as db:
            token = db.execute("SELECT token FROM users").fetchone()[0]
            self.assertNotIn(self.key.encode(), token)
            self.assertEqual(self.store.vault.decrypt(token).decode(), self.key)
        self.assertNotIn(self.key, self.c.get("/api/me").text)

    def test_no_retry_after_submit_timeout(self):
        self.assertEqual(self.enqueue().status_code, 400)
        self.set_key()
        self.assertEqual(self.enqueue(price=0).status_code, 400)
        self.assertEqual(self.enqueue().status_code, 202)
        self.assertEqual(self.enqueue().status_code, 409)
        calls = []

        class Timeout:
            def __init__(self, k):
                pass

            def upload(self, path):
                return "file-1"

            def submit(self, obj):
                calls.append(1)
                raise requests.Timeout()

        w = worker.Worker(self.store, Timeout)
        w.step()
        self.assertEqual(self.job()["status"], "failed")
        self.assertFalse(w.step())
        self.assertEqual(calls, [1])

    def test_muse_round_trip(self):
        self.set_key()
        self.state["guide"] = True
        self.save()
        self.assertEqual(self.enqueue(rev=1).status_code, 202)
        payloads = []

        class Offline:
            def __init__(self, k):
                pass

            def upload(self, path):
                assert path.is_file()
                return "file-" + path.suffix

            def submit(self, obj):
                payloads.append(obj)
                return {"status": "queued", "id": "video_demo"}

            def poll(self, v):
                return {"status": "completed", "id": v}

            def download(self, v, path):
                media.ff("-f", "lavfi", "-i", "color=red:s=1280x720:r=24:d=4", *media.CODEC, path)

        w = worker.Worker(self.store, Offline)
        w.step()
        self.assertEqual(self.job()["status"], "queued")
        obj = payloads[0]
        self.assertEqual(obj["model"], "muse-video-2.0")
        self.assertEqual(obj["resolution"], "720p")
        self.assertEqual(len(obj["safety_identifier"]), 64)
        self.assertEqual(obj["reference_audios"], [{"file_id": "file-.wav"}])
        self.assertEqual(len(obj["reference_images"]), 2)
        with self.store.db(True) as db:
            db.execute("UPDATE jobs SET due=0")
        worker.Worker(self.store, Offline).step()
        self.assertEqual(self.job()["status"], "completed")
        self.assertEqual(len(payloads), 1)
        self.assertEqual(self.c.get(self.url).json["assets"][0]["kind"], "video")

    def test_legacy_music_and_track_validation(self):
        assets = {a["id"]: a for a in self.project["assets"]}
        ident = self.state["song"]
        self.state["offset"] = 5
        self.assertEqual(media.soundtrack(self.state, assets), [dict(id=ident, start=5, duration=27)])
        self.state.update(
            music=[dict(id=ident, start=4, duration=14, speed=2), dict(id=ident, start=0, duration=1)],
            cue=14.5,
            guide=True,
        )
        result = model.normalize(self.state, assets)
        self.assertEqual((result["offset"], result["song"]), (4, ident))
        self.assertEqual(model.quote(result, assets), 64)
        result["cue"] = 15
        with self.assertRaises(model.Problem):
            model.quote(result, assets)
        for patch in [
            dict(id="foreign"),
            dict(id=self.state["refs"][0]),
            dict(duration=-2),
            dict(speed=0),
            dict(speed=True),
            dict(speed=1.8),
            dict(start=5),
        ]:
            with self.subTest(patch=patch), self.assertRaises(model.Problem):
                model.normalize({**self.state, "music": [{**result["music"][0], **patch}]}, assets)
        self.state["music"] = []
        clean = model.normalize(self.state, assets)
        self.assertIsNone(clean["song"])
        self.assertFalse(clean["guide"])
        self.assertEqual(clean["offset"], 0)
        self.assertIn(b'<symbol id="CloudCheck"', self.c.get("/").data)

    def test_music_cue_spans_edits(self):
        import math
        import struct
        import wave

        folder = self.store.files
        assets = {}
        for ident in ("silent", "tone"):
            with wave.open(str(folder / (ident + ".wav")), "wb") as wav:
                wav.setparams((1, 2, 48000, 48000, "NONE", "PCM"))
                wav.writeframes(
                    b"".join(
                        struct.pack("<h", round(9000 * math.sin(i * 0.1)) if ident == "tone" else 0)
                        for i in range(48000)
                    )
                )
            assets[ident] = dict(id=ident, file=ident + ".wav", kind="audio", sound=True, duration=1)
        self.state.update(
            refs=[],
            shots=[],
            music=[
                dict(id="tone", start=0, duration=0.5, speed=2),
                dict(id="silent", start=0.1, duration=0.5),
            ],
            cue=0.25,
            guide=True,
        )
        state = model.normalize(self.state, assets)

        def upload(path):
            with wave.open(str(path), "rb") as wav:
                self.assertEqual(wav.getnframes(), 36000)
                self.assertTrue(any(wav.readframes(10000)))
                wav.setpos(14000)
                self.assertFalse(any(wav.readframes(21000)))
            return "local-test"

        result = worker.payload(state, assets, folder, "test", upload, self.store.root)
        self.assertEqual(result["reference_audios"], [dict(file_id="local-test")])
        self.assertNotIn("reference_videos", result)

    def test_muse_reference_frame_exact_with_audio(self):
        folder = self.store.files
        src = folder / "muse-input.mp4"
        # Reproduce a video with a 20.98-second container/audio track but
        # fewer video frames; Muse rejects these mismatches before generation.
        media.ff("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25:duration=20.84",
                 "-f", "lavfi", "-i", "sine=frequency=440:duration=21",
                 "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast",
                 "-c:a", "aac", src, timeout=120)
        dest = folder / "muse-clean.mp4"
        media.prepare_muse_video(src, "16:9", dest, 20)
        import subprocess
        info = json.loads(subprocess.check_output([
            "ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
            "-show_entries", "stream=nb_read_frames:format=duration", "-of", "json", str(dest)]))
        self.assertEqual(int(info["streams"][0]["nb_read_frames"]), 480)
        self.assertAlmostEqual(float(info["format"]["duration"]), 20, delta=0.025)
        self.assertTrue(media.probe(dest)[1])

    def test_reverse_freeze_speed_and_export(self):
        folder = self.store.files
        src = folder / "fixture.mp4"
        media.ff(
            "-f",
            "lavfi",
            "-i",
            "color=red:s=160x90:r=24:d=2",
            "-f",
            "lavfi",
            "-i",
            "color=blue:s=160x90:r=24:d=2",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=330:duration=4",
            "-filter_complex",
            "[0:v][1:v]concat=n=2:v=1:a=0[v]",
            "-map",
            "[v]",
            "-map",
            "2:a",
            *media.CODEC,
            *media.AAC,
            src,
        )
        item = media.ingest(src, "video", folder, model.uid(), "16:9", native=True)
        item.update(name="Two colors", origin="upload")
        with self.store.db(True) as db:
            model.media_add(db, self.pid, item)

        def extract(operation, **params):
            return self.c.post(
                self.url + "/extract", json=dict(id=item["id"], operation=operation, **params)
            )

        self.assertEqual(extract("reverse", start=2, duration=3).status_code, 400)
        self.assertEqual(extract("freeze", start=4).status_code, 400)
        self.assertEqual(extract("other", start=0).status_code, 400)
        back = extract("reverse", start=0.5, duration=3)
        self.assertEqual(back.status_code, 201, back.json)
        back = back.json
        self.assertEqual(back["reverseOf"], item["id"])
        self.assertTrue(back["sound"])
        still = extract("freeze", start=2.1)
        self.assertEqual(still.status_code, 201, still.json)
        still = still.json
        self.assertEqual(still["kind"], "image")
        self.state.update(
            music=[],
            song=None,
            shots=[
                dict(id=back["id"], start=0, duration=1.5, speed=2),
                dict(id=still["id"], start=0, duration=0.5),
                dict(id=item["id"], start=0.5, duration=0.5, speed=0.5),
            ],
        )
        self.save()
        self.assertEqual(self.enqueue("export", 1).status_code, 202)
        worker.Worker(self.store).step()
        job = self.job()
        self.assertEqual(job["status"], "completed", job)
        video = folder / (job["output"] + ".mp4")
        _, sound, seconds = media.probe(video)
        self.assertTrue(sound)
        self.assertAlmostEqual(seconds, 2.5, places=2)
        for t, blue in [
            (0.1, True),
            (0.65, True),
            (0.87, False),
            (1.4, False),
            (1.7, True),
            (2.2, False),
        ]:
            rgb = media.ff(
                "-ss",
                t,
                "-i",
                video,
                "-vf",
                "scale=1:1,format=rgb24",
                "-an",
                "-frames:v",
                1,
                "-f",
                "rawvideo",
                "pipe:1",
            )
            self.assertEqual(rgb[2] > rgb[0], blue, (t, rgb))
        self.assertTrue((folder / item["file"]).is_file())

    def test_local_model_capability_and_keyless_enqueue(self):
        import dreamshaper
        payload=dict(id=model.uid(),kind="storyboard",revision=self.project["revision"],
                     model=dreamshaper.MODEL,quality="preview",imagePrompt="Local landscape",
                     cents=0,playheadImage=dict(start=0,duration=1,timeline=self.state["shots"]))
        with patch("dreamshaper.status",return_value={"supported":False,"available":False}):
            self.assertFalse(self.c.get("/api/me").json["localImage"]["available"])
            response=self.c.post(self.url+"/jobs",json=payload)
            self.assertEqual(response.status_code,503,response.json)
        with patch("dreamshaper.status",return_value={"supported":True,"available":True}):
            self.assertTrue(self.c.get("/api/me").json["localImage"]["available"])
            response=self.c.post(self.url+"/jobs",json=payload)
            self.assertEqual(response.status_code,202,response.json)
            self.assertEqual(self.job()["price"],0)

    def test_procedural_job_without_provider_key(self):
        payload = dict(id=model.uid(), kind="procedural", revision=self.project["revision"],
                       start=1, duration=1, timeline=self.state["shots"],
                       settings=dict(shape="triangle", pattern="wave", mode="overlay"))
        invalid = dict(payload, settings=dict(shape="invalid"))
        self.assertEqual(self.c.post(self.url + "/jobs", json=invalid).status_code, 400)
        self.assertEqual(self.c.post(self.url + "/jobs", json=payload).status_code, 202)
        response = self.c.get(self.url + "/jobs/" + payload["id"] + "/procedural")
        self.assertEqual(response.status_code, 200)
        task = response.json["task"]
        self.assertEqual(task["settings"]["shape"], "triangle")
        self.assertEqual(task["placement"][task["index"]], dict(slot="generated",start=0,duration=1))
        self.assertEqual(self.job()["price"], 0)

    def test_export_selected_range(self):
        self.state["shots"] = self.state["shots"][:2]
        for shot in self.state["shots"]:
            shot["duration"] = 0.5
        self.save()
        payload = dict(id=model.uid(), kind="export", revision=1, cents=0,
                       exportRange=dict(start=6, frames=12))
        invalid = dict(payload, exportRange=dict(start=20, frames=12))
        self.assertEqual(self.c.post(self.url + "/jobs", json=invalid).status_code, 400)
        self.assertEqual(self.c.post(self.url + "/jobs", json=payload).status_code, 202)
        worker.Worker(self.store).step()
        job = self.job()
        self.assertEqual(job["status"], "completed", job)
        _, _, duration = media.probe(self.store.files / (job["output"] + ".mp4"))
        self.assertAlmostEqual(duration, 0.5, places=1)

    def test_export(self):
        self.state["shots"] = self.state["shots"][:2]
        for s in self.state["shots"]:
            s["duration"] = 0.5
        self.save()
        self.assertEqual(self.enqueue("export", 1).status_code, 202)
        worker.Worker(self.store).step()
        job = self.job()
        self.assertEqual(job["status"], "completed", job)
        v, a, d = media.probe(self.store.files / (job["output"] + ".mp4"))
        self.assertTrue(a)
        self.assertAlmostEqual(d, 1, places=1)
        self.assertEqual(v["width"], 1280)
        self.assertEqual(v["avg_frame_rate"], "24/1")


if __name__ == "__main__":
    unittest.main()
