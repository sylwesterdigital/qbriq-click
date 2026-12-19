"""Generate timestamped captions directly from the music track, without images."""
import os
import tempfile
import threading
import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server
import studio
import worker


class DirectCaptionGenerationTests(unittest.TestCase):
    def test_generate_review_apply_and_correct_from_track(self):
        with tempfile.TemporaryDirectory() as root, sync_playwright() as pw:
            app = studio.create_app(root, False)
            server = make_server("127.0.0.1", 0, app, threaded=True)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                browser = pw.chromium.launch(executable_path=os.getenv("QBRIQ_TEST_CHROMIUM"))
                p = browser.new_page(viewport={"width": 1400, "height": 900})
                errors = []
                p.on("pageerror", lambda e: errors.append(str(e)))
                p.goto(f"http://127.0.0.1:{server.server_port}/")
                expect(p.locator("#title")).to_have_text("Red Signal")
                p.click("#captionTrackLabel")
                expect(p.locator("#modal h2")).to_have_text("Captions")
                expect(p.locator("#transcribeSong")).to_be_disabled()
                expect(p.locator("#generateStoryboard")).to_be_hidden()
                p.click('[data-act="close"]')
                p.evaluate("saveKey('offline-ui-test-key')")
                p.click("#captionLane .captionEmpty")
                expect(p.locator("#transcribeSong")).to_have_text("Generate captions · $0.01")
                expect(p.locator("#transcribeSong")).to_be_enabled()
                shots = p.evaluate("JSON.stringify(S.shots)")
                music = p.evaluate("JSON.stringify(S.music)")
                p.click("#transcribeSong")
                expect(p.locator("#progress")).to_be_visible()
                self.assertEqual(p.evaluate("project.jobs[0].kind"), "caption")
                self.assertEqual(p.evaluate("project.jobs[0].price"), 1)
                calls = []

                class Fake:
                    def __init__(self, token):
                        self.token = token

                    def transcribe(self, path):
                        assert Path(path).exists()
                        calls.append("transcribe")
                        return {"turns": [{"startMs": 1000, "endMs": 4000, "transcript": "Golden lite"},
                                          {"startMs": 7000, "endMs": 9000, "transcript": "Silver sky"}]}

                    def correct_lyrics(self, rows, lyrics):
                        assert "Golden light" in lyrics
                        calls.append("correct")
                        return ["Golden light", "Silver sky"]

                w = worker.Worker(app.store, Fake)
                self.assertTrue(w.step())
                p.evaluate("poll()")
                expect(p.locator("#modal h2")).to_have_text("Captions")
                expect(p.locator(".captionRow")).to_have_count(2)
                expect(p.locator(".captionRow").first.locator("textarea")).to_have_value("Golden lite")
                expect(p.locator("#generateStoryboard")).to_be_hidden()
                self.assertEqual(p.evaluate("S.storyboard?.captions?.length || 0"), 0)
                p.click("#captionSave")
                expect(p.locator(".captionEvent")).to_have_count(2)
                expect(p.locator(".captionEvent").first).to_have_text("Golden lite")
                p.evaluate("flush()")
                p.click("#captionTrackLabel")
                p.fill("#storyLyrics", "Golden light\nSilver sky")
                p.click("#alignLyrics")
                expect(p.locator("#progress")).to_be_visible()
                self.assertTrue(w.step())
                p.evaluate("poll()")
                expect(p.locator("#modal h2")).to_have_text("Captions")
                expect(p.locator(".captionRow").first.locator("textarea")).to_have_value("Golden light")
                # Corrections aren't placed on the timeline until explicitly applied.
                self.assertEqual(p.evaluate("S.storyboard.captions[0].text"), "Golden lite")
                p.click("#captionSave")
                expect(p.locator(".captionEvent").first).to_have_text("Golden light")
                p.evaluate("flush()")
                self.assertEqual(p.evaluate("JSON.stringify(S.shots)"), shots)
                self.assertEqual(p.evaluate("JSON.stringify(S.music)"), music)
                self.assertEqual(calls, ["transcribe", "correct"])
                p.reload()
                expect(p.locator(".captionEvent")).to_have_count(2)
                expect(p.locator(".captionEvent").first).to_have_text("Golden light")
                p.set_viewport_size({"width": 390, "height": 844})
                p.click("#captionTrackLabel")
                expect(p.locator("#transcribeSong")).to_be_visible()
                self.assertTrue(p.evaluate("modal.scrollWidth <= modal.clientWidth+1"))
                self.assertFalse(errors, errors)
                browser.close()
            finally:
                server.shutdown()
                thread.join()
                server.server_close()
