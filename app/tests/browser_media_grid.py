"""Verify thumbnail dimensions and local scrolling for large media libraries."""
import os
import tempfile
import threading
import unittest

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server
import studio


class MediaGridBrowserTests(unittest.TestCase):
    def test_media_thumbnails_do_not_shrink_with_asset_count(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        app = studio.create_app(tmp.name, False)
        server = make_server("127.0.0.1", 0, app, threaded=True)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        pw = sync_playwright().start()
        self.addCleanup(pw.stop)
        browser = pw.chromium.launch(executable_path=os.getenv("QBRIQ_TEST_CHROMIUM"))
        self.addCleanup(browser.close)
        p = browser.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.goto(f"http://127.0.0.1:{server.server_port}/")
        expect(p.locator("#title")).to_have_text("Red Signal")
        # Reuse real sample thumbnails and waveform with synthetic counts. The
        # fixture changes only the browser's media list, not persisted data.
        p.evaluate("window.originalAssets = project.assets.slice()")
        for width,height in ((1440,900),(1150,760),(980,800),(375,760),(600,800)):
            with self.subTest(viewport=(width,height)):
                p.set_viewport_size({"width":width,"height":height})
                if not p.locator("#bin").is_visible():
                    p.click('[data-act="media"]')
                expect(p.locator("#bin")).to_be_visible()
                p.evaluate("project.assets = window.originalAssets.slice(); mediaBin()")
                p.click('[data-filter="image"]')
                tile = p.locator("#assets .asset.image .tile").first
                expect(tile).to_be_visible()
                before = tile.bounding_box()
                self.assertGreater(before["height"], 40)
                self.assertAlmostEqual(before["width"]/before["height"],1.32,delta=.04)
                header = p.locator("#bin .bar").bounding_box()
                timeline = p.locator("#timeline").bounding_box()
                p.evaluate("""project.assets = [...window.originalAssets,
                    ...Array.from({length:50}, (_,i)=>({...window.originalAssets.find(a=>a.kind==='image'),name:'Storyboard still '+i}))];
                    mediaBin()""")
                expect(p.locator("#assets .asset.image")).to_have_count(54)
                after = tile.bounding_box()
                self.assertAlmostEqual(before["width"],after["width"],delta=1)
                self.assertAlmostEqual(before["height"],after["height"],delta=1)
                # Every visible tile keeps the intended aspect ratio.
                sizes = p.locator("#assets .asset.image .tile").evaluate_all(
                    "(els)=>els.map(e=>[e.getBoundingClientRect().width,e.getBoundingClientRect().height])")
                for w,h in sizes:
                    self.assertAlmostEqual(w/ h,1.32,delta=.04)
                scroll = p.locator("#assets").evaluate("(e)=>[e.scrollHeight,e.clientHeight]")
                self.assertGreater(scroll[0],scroll[1]+50)
                p.locator("#assets").evaluate("(e)=>e.scrollTop=e.scrollHeight")
                last = p.locator("#assets .asset.image").last
                self.assertTrue(last.is_visible())
                viewport_bottom = p.locator("#assets").bounding_box()["y"]+p.locator("#assets").bounding_box()["height"]
                self.assertLess(last.bounding_box()["y"], viewport_bottom)
                position = p.locator("#assets").evaluate("(e)=>e.scrollTop")
                self.assertGreater(position,0)
                p.evaluate("mediaBin()")
                self.assertAlmostEqual(p.locator("#assets").evaluate("(e)=>e.scrollTop"),position,delta=1)
                self.assertAlmostEqual(p.locator("#bin .bar").bounding_box()["y"],header["y"],delta=1)
                self.assertAlmostEqual(p.locator("#timeline").bounding_box()["y"],timeline["y"],delta=1)
                p.click('[data-filter="audio"]')
                self.assertEqual(p.locator("#assets").evaluate("(e)=>e.scrollTop"),0)
                expect(p.locator("#assets .asset.audio .tile").first).to_have_css("height","64px")
        self.assertEqual(errors,[])
