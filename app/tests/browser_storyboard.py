"""Exercise the storyboard editor and the real queued worker with local provider fixtures."""
import os
import tempfile
import threading
import time
import unittest

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server
import media
import model
import studio
import worker


class BrowserStoryboard(unittest.TestCase):
    def test_caption_import_generate_and_apply(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        app=studio.create_app(temp.name,False)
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
        page=browser.new_page(viewport={"width":1400,"height":900})
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(f"http://127.0.0.1:{server.server_port}/")
        expect(page.locator("#title")).to_have_text("Red Signal")
        page.evaluate("saveKey('offline-ui-test-key')")
        page.click('[data-act="storyboard"]')
        expect(page.locator("#modal")).to_contain_text("Lyrics storyboard")
        page.locator("#captionFile").set_input_files({"name":"lyrics.srt","mimeType":"text/plain",
            "buffer":b"1\n00:00:01,000 --> 00:00:04,000\nGolden light\n\n2\n00:00:07,000 --> 00:00:09,000\nSilver sky\n\n3\n00:00:11,000 --> 00:00:15,000\nHome again\n"})
        expect(page.locator(".captionRow")).to_have_count(3)
        page.fill("#storyGroup","2")
        page.select_option("#storyQuality","preview")
        page.uncheck("#storyContinuity")
        expect(page.locator("#generateStoryboard")).to_contain_text("Generate 2 images")
        expect(page.locator("#generateStoryboard")).to_contain_text("$0.02")
        page.click("#captionSave")
        page.evaluate("flush()")
        page.click('[data-act="close"]')
        page.reload()
        expect(page.locator("#title")).to_have_text("Red Signal")
        page.click('[data-act="storyboard"]')
        expect(page.locator(".captionRow")).to_have_count(3)
        expect(page.locator("#storyGroup")).to_have_value("2")
        page.click("#generateStoryboard")
        expect(page.locator("#progress")).to_be_visible()
        class Fake:
            def __init__(self,token):pass
            def generate_image(self,prompt,size,owner,images,dest):
                media.ff("-i",model.BASE/"demo/0.jpg","-frames:v",1,dest)
        w=worker.Worker(app.store,Fake)
        self.assertTrue(w.step());self.assertTrue(w.step())
        page.evaluate("poll()")
        expect(page.locator("#modal")).to_contain_text("Storyboard results")
        expect(page.locator("#applyStoryboard")).to_be_enabled()
        page.click("#applyStoryboard")
        self.assertEqual(page.evaluate("S.shots.map(s=>s.duration)"),[11,21])
        self.assertEqual(page.evaluate("total()"),32)
        self.assertEqual(page.evaluate("S.music.length"),1)
        page.evaluate("flush()")
        page.reload()
        expect(page.locator("#title")).to_have_text("Red Signal")
        self.assertEqual(page.evaluate("S.shots.length"),2)
        self.assertEqual(errors,[])
