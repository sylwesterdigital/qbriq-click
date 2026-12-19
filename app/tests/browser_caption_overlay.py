"""Local Chromium: caption display, style preview, persistence and export checkbox."""
import os
import tempfile
import threading
import unittest

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server
import studio


class CaptionOverlayBrowserTests(unittest.TestCase):
    def test_caption_toggle_appearance_and_export(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        app=studio.create_app(tmp.name,False)
        server=make_server("127.0.0.1",0,app,threaded=True)
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        pw=sync_playwright().start()
        self.addCleanup(pw.stop)
        browser=pw.chromium.launch(executable_path=os.getenv("QBRIQ_TEST_CHROMIUM"))
        self.addCleanup(browser.close)
        p=browser.new_page(viewport={"width":1400,"height":900})
        errors=[]
        p.on("pageerror",lambda err:errors.append(str(err)))
        p.goto(f"http://127.0.0.1:{server.server_port}/")
        expect(p.locator("#title")).to_have_text("Red Signal")
        p.click('[data-act="storyboard"]')
        p.locator("#captionFile").set_input_files({"name":"lyrics.srt","mimeType":"text/plain",
            "buffer":b"1\n00:00:01,000 --> 00:00:04,000\nGolden light\n\n2\n00:00:07,000 --> 00:00:09,000\nSilver sky\n"})
        expect(p.locator(".captionRow")).to_have_count(2)
        p.click("#captionSave")
        p.evaluate("flush()")
        p.click('[data-act="close"]')
        overlay=p.locator("#captionOverlay")
        expect(overlay).to_be_hidden()
        p.evaluate("seek(1)")
        expect(overlay).to_have_text("Golden light")
        expect(overlay).to_be_visible()
        p.evaluate("seek(4)")
        expect(overlay).to_be_hidden()
        p.evaluate("seek(7.25)")
        expect(overlay).to_have_text("Silver sky")
        p.click("#captionToggle")
        expect(overlay).to_be_hidden()
        p.click("#captionToggle")
        expect(overlay).to_be_visible()
        p.click('[data-act="captionSettings"]')
        expect(p.locator("#captionDemoText")).to_have_text("Silver sky")
        p.select_option("#ccFamily","serif")
        p.uncheck("#ccBold")
        p.check("#ccItalic")
        p.check("#ccBurn")
        p.locator("#ccSize").fill("7")
        p.locator("#ccColor").fill("#ffdd00")
        p.locator("#ccOutline").fill("3")
        p.locator("#ccOpacity").fill("80")
        expect(p.locator("#captionDemoText")).to_have_css("color","rgb(255, 221, 0)")
        p.click('#captionStyleForm button[type="submit"]')
        expect(overlay).to_have_css("color","rgb(255, 221, 0)")
        expect(overlay).to_have_css("font-style","italic")
        p.evaluate("flush()")
        p.reload()
        expect(p.locator("#title")).to_have_text("Red Signal")
        p.evaluate("seek(2)")
        expect(overlay).to_have_css("color","rgb(255, 221, 0)")
        expect(overlay).to_be_visible()
        p.click('[data-act="export"]')
        expect(p.locator("#exportCaptions")).to_be_checked()
        p.uncheck("#exportCaptions")
        p.click("#submitJob")
        expect(p.locator("#progress")).to_be_visible()
        with app.store.db() as db:
            import json
            saved=json.loads(db.execute("SELECT state FROM jobs WHERE kind='export'").fetchone()[0])
            self.assertFalse(saved["captionStyle"]["burnIn"])
        self.assertEqual(errors,[])
