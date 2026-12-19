"""Model selector, pricing, separate API key, and queued xAI storyboard."""
import os
import tempfile
import threading
import unittest
from playwright.sync_api import sync_playwright, expect
from unittest.mock import patch
from test_provider_checks import Reply
from werkzeug.serving import make_server
import studio

class XaiStoryboardBrowserTests(unittest.TestCase):
    def test_model_selection_and_price(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        server=make_server("127.0.0.1",0,studio.create_app(tmp.name,False),threaded=True)
        t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
        self.addCleanup(server.server_close);self.addCleanup(t.join);self.addCleanup(server.shutdown)
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.getenv("QBRIQ_TEST_CHROMIUM"))
            p=browser.new_page(viewport={"width":1400,"height":900})
            errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
            p.goto(f"http://127.0.0.1:{server.server_port}/")
            expect(p.locator("#title")).to_have_text("Red Signal")
            p.click("#storageInfo")
            p.fill("#xaiKey","mock-xai-key-not-real")
            p.click("#xaiKeyForm button[type=submit], #xaiKeyForm button.primary")
            p.click('[data-act="storyboard"]')
            p.locator("#captionFile").set_input_files({"name":"lyrics.srt","mimeType":"text/plain","buffer":b"1\n00:00:01,000 --> 00:00:04,000\nGolden sky\n\n2\n00:00:18,000 --> 00:00:20,000\nViolet sky\n"})
            p.select_option("#storyModel","grok-imagine-video-1.5-lite")
            p.select_option("#storyQuality","preview")
            expect(p.locator("#storyPlan")).to_contain_text("3 video clips")
            expect(p.locator("#storyPlan")).to_contain_text("$0.64")
            expect(p.locator("#storyRefs")).to_be_disabled()
            p.select_option("#storyModel","grok-imagine-video-1.5")
            expect(p.locator("#storyPlan")).to_contain_text("$2.56")
            p.select_option("#storyModel","grok-imagine-image-2.0")
            expect(p.locator("#storyPlan")).to_contain_text("$0.08")
            p.select_option("#storyModel","grok-imagine-image")
            expect(p.locator("#storyPlan")).to_contain_text("$0.04")
            with patch("provider_checks.requests.request",return_value=Reply(
                    {"models":[{"id":"grok-imagine-image"}]})) as req:
                p.click("#storyModelCheck")
                expect(p.locator("#storyModelCheckResult")).to_contain_text("grok-imagine-image available")
                self.assertEqual(req.call_args.args[0],"GET")
            p.select_option("#storyModel","grok-imagine-image-2.0")
            expect(p.locator("#storyModelCheckResult")).to_be_hidden()
            p.click("#generateStoryboard")
            expect(p.locator("#progress")).to_be_visible()
            self.assertTrue(p.evaluate("project.jobs.some(j=>j.kind==='storyboard'&&j.price===8)"))
            self.assertFalse(errors,errors)
            browser.close()
