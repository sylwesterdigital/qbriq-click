"""Optional browser test for a full timeline-reference workflow without Meta."""
import os
import tempfile
import threading
import unittest

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server
import studio


class TimelineReferenceBrowserTests(unittest.TestCase):
    def test_attach_adjust_save_generate(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        app = studio.create_app(tmp.name, False)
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
        p = browser.new_page(viewport={"width": 1400, "height": 900})
        errors = []
        p.on("pageerror", lambda err: errors.append(str(err)))
        p.goto(f"http://127.0.0.1:{server.server_port}/")
        expect(p.locator("#title")).to_have_text("Red Signal")
        p.click("#timelineRefButton")
        expect(p.locator("#timelineRefLength")).to_have_value("30")
        p.fill("#timelineRefStart", "3")
        p.fill("#timelineRefLength", "12")
        p.click("#timelineRefForm [type=submit]")
        expect(p.locator(".ref.timelineRef")).to_contain_text("@Video1")
        expect(p.locator(".timelineRefRange")).to_have_count(1)
        self.assertEqual(p.evaluate("S.timelineRef"), {"start": 72, "frames": 288})
        p.select_option("#duration", "10")
        expect(p.locator("#price")).to_have_text("$1.76")
        p.click('[data-mode="edit"]')
        p.fill("#prompt", "Restyle @Video1 with @Image1")
        p.evaluate("flush()")
        p.reload()
        expect(p.locator(".timelineRef")).to_contain_text("12 s")
        p.click(".ref.timelineRef .refSwap")
        expect(p.locator("#timelineRefStart")).to_have_value("3")
        p.fill("#timelineRefStart", "24")
        expect(p.locator("#timelineRefForm [type=submit]")).to_be_disabled()
        p.fill("#timelineRefStart", "2")
        p.fill("#timelineRefLength", "10")
        p.click("#timelineRefForm [type=submit]")
        p.click(".ref.timelineRef .refRemove")
        expect(p.locator(".ref.timelineRef")).to_have_count(0)
        self.assertNotIn("@Video1", p.input_value("#prompt"))
        p.click("#timelineRefButton")
        p.fill("#timelineRefLength", "10")
        p.click("#timelineRefForm [type=submit]")
        p.fill("#prompt", "Transform @Video1")
        p.evaluate("saveKey('mock-only-browser-key')")
        p.click("#make")
        expect(p.locator("#modal")).to_contain_text("Studio will render the selected timeline range")
        expect(p.locator("#submitJob")).to_contain_text("$1.60")
        p.click("#submitJob")
        expect(p.locator("#progress")).to_be_visible()
        project = p.evaluate("project")
        self.assertEqual(project["jobs"][0]["kind"], "muse")
        self.assertEqual(len(project["assets"]), 5)
        self.assertEqual(errors, [])
