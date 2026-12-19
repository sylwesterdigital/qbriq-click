"""Exercise click-to-edit, timing validation, undo, new events and storage UI."""
import os
import tempfile
import threading
import unittest

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server
import studio


class CaptionTimelineBrowserTests(unittest.TestCase):
    def test_edit_timeline_events(self):
        with tempfile.TemporaryDirectory() as root, sync_playwright() as pw:
            server=make_server("127.0.0.1",0,studio.create_app(root,False),threaded=True)
            thread=threading.Thread(target=server.serve_forever,daemon=True)
            thread.start()
            self.addCleanup(server.server_close)
            self.addCleanup(thread.join)
            self.addCleanup(server.shutdown)
            browser=pw.chromium.launch(executable_path=os.getenv("QBRIQ_TEST_CHROMIUM"))
            p=browser.new_page(viewport={"width":1400,"height":900})
            errors=[]
            p.on("pageerror",lambda err:errors.append(str(err)))
            url=f"http://127.0.0.1:{server.server_port}/"
            p.goto(url)
            expect(p.locator("#title")).to_have_text("Red Signal")
            expect(p.locator("#storageAmount")).to_contain_text("20.0 GiB")
            p.click("#storageInfo")
            expect(p.locator(".workspaceStorage")).to_contain_text("Physical disk:")
            p.click('[data-act="close"]')
            p.click('[data-act="storyboard"]')
            p.locator("#captionFile").set_input_files({"name":"lyrics.srt","mimeType":"text/plain",
                "buffer":b"1\n00:00:01,000 --> 00:00:04,000\nGolden light\n\n2\n00:00:07,000 --> 00:00:09,000\nSilver sky\n"})
            p.click("#captionSave")
            p.evaluate("flush()")
            p.click('[data-act="close"]')
            events=p.locator(".captionEvent")
            expect(events).to_have_count(2)
            p.click("#captionToggle")
            events.first.click()
            expect(p.locator("#timelineCaptionText")).to_have_value("Golden light")
            p.fill("#timelineCaptionText","Corrected lyric")
            p.fill("#timelineCaptionEnd","7.2")
            p.click("#timelineCaptionForm button[type=submit]")
            expect(p.locator("#timelineCaptionForm")).to_be_visible()
            p.fill("#timelineCaptionEnd","3.75")
            p.click("#timelineCaptionForm button[type=submit]")
            expect(events.first).to_have_text("Corrected lyric")
            p.evaluate("flush()")
            expect(p.locator("#captionOverlay")).to_be_hidden()
            p.click("#captionToggle")
            expect(p.locator("#captionOverlay")).to_have_text("Corrected lyric")
            p.click('[data-act="undo"]')
            p.click('[data-act="undo"]')
            expect(events.first).to_have_text("Golden light")
            p.evaluate("seek(5,false)")
            p.click("#captionTrackLabel")
            expect(p.locator("#modal h2")).to_have_text("Captions")
            expect(p.locator("#transcribeSong")).to_contain_text("Generate captions")
            expect(p.locator("#generateStoryboard")).to_be_hidden()
            p.click("#captionAdd")
            p.locator(".captionRow").nth(1).locator("textarea").fill("New caption")
            p.locator(".captionRow").nth(1).locator("input").nth(1).fill("6.5")
            p.click("#captionSave")
            expect(events).to_have_count(3)
            p.evaluate("flush()")
            original=p.evaluate("JSON.stringify(S.shots)")
            p.reload()
            expect(events).to_have_count(3)
            expect(events.nth(1)).to_have_text("New caption")
            events.nth(1).click()
            p.click("#deleteTimelineCaption")
            expect(events).to_have_count(2)
            self.assertEqual(p.evaluate("JSON.stringify(S.shots)"),original)
            p.evaluate("flush()")
            for width,height in [(1366,768),(390,844)]:
                p.set_viewport_size({"width":width,"height":height})
                expect(events.first).to_be_visible()
                self.assertTrue(p.evaluate("document.querySelector('#captionLane').getBoundingClientRect().bottom <= document.querySelector('#timeline').getBoundingClientRect().bottom+1"))
            self.assertFalse(errors,errors)
            browser.close()
