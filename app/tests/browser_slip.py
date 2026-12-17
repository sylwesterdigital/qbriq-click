"""Optional Playwright regression for timeline slip gestures on a temporary local project."""

from copy import deepcopy
import os
import tempfile
import threading
import unittest

from playwright.sync_api import sync_playwright
from werkzeug.serving import make_server

import media
import model
import studio


class SlipTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        app = studio.create_app(tmp.name, False)
        client = app.test_client()
        client.environ_base["HTTP_X_QBRIQ"] = "studio"
        pid = client.get("/api/projects").json["items"][0]["id"]
        url = "/api/projects/" + pid
        project = client.get(url).json
        folder = app.store.files
        path = folder / "fixture.mp4"
        media.ff("-f", "lavfi", "-i", "testsrc2=s=160x90:r=24:d=12", *media.CODEC, path)
        video = media.ingest(path, "video", folder, model.uid(), "16:9", native=True)
        video.update(name="Test video", origin="upload")
        with app.store.db(True) as db:
            model.media_add(db, pid, video)
        state = project["state"]
        state["shots"] = [
            dict(state["shots"][0], duration=1),
            dict(id=video["id"], duration=2, start=1, speed=2),
            dict(state["shots"][1], duration=1),
        ]
        state["music"] = [dict(id=state["song"], duration=4, start=2)]
        response = client.put(url, json=dict(state=state, revision=project["revision"]))
        self.assertEqual(response.status_code, 200, response.json)

        server = make_server("127.0.0.1", 0, app, threaded=True)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        playwright = sync_playwright().start()
        self.addCleanup(playwright.stop)
        browser = playwright.chromium.launch(executable_path=os.getenv("QBRIQ_TEST_CHROMIUM"))
        self.addCleanup(browser.close)
        page = self.page = browser.new_page(viewport={"width": 1400, "height": 900})
        page.goto(f"http://127.0.0.1:{server.server_port}/")
        self.shot = page.locator('[data-shot="1"]')
        self.shot.wait_for()

    def drag(self, clip, distance, fine=False):
        page = self.page
        clip.hover()
        box = (clip if fine else clip.locator("[data-slip]")).bounding_box()
        x = box["x"] + box["width"] / 2
        y = box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        if fine:
            page.keyboard.down("Alt")
        page.mouse.down()
        page.mouse.move(x + distance, y, steps=5)

    def test_slip(self):
        page = self.page
        js = page.evaluate
        original = js("S")
        self.assertEqual(page.locator('[data-shot="0"] [data-slip]').count(), 0)
        self.shot.click()
        geometry = "$$('.clip').map(el => [el.offsetLeft, el.offsetWidth])"
        before = js(geometry)
        self.drag(self.shot, 650)
        self.assertEqual(js("trimDrag.draft.start"), 8)  # 12 source seconds minus 2s at 2x
        self.assertEqual(js(geometry), before)
        self.assertEqual(js("S"), original)
        self.assertEqual(js("undo.length"), 0)
        page.mouse.up()
        expected = deepcopy(original)
        expected["shots"][1]["start"] = 8
        self.assertEqual(js("S"), expected)
        self.assertEqual(js("undo.length"), 1)
        page.keyboard.press("Control+z")
        self.assertEqual(js("S"), original)
        page.keyboard.press("Control+Shift+z")
        self.assertEqual(js("S"), expected)

        self.drag(self.shot, -80, fine=True)
        self.assertLess(js("trimDrag.draft.start"), 8)
        page.keyboard.press("Escape")
        page.mouse.up()
        page.keyboard.up("Alt")
        self.assertEqual(js("S"), expected)
        self.assertEqual(js("undo.length"), 1)

        music = page.locator('[data-music="0"]')
        self.drag(music, -160)
        page.mouse.up()
        expected["music"][0]["start"] = expected["offset"] = 0
        self.assertEqual(js("S"), expected)
        js("flush()")
        page.reload()
        self.shot.wait_for()
        self.assertEqual(js("S"), expected)
