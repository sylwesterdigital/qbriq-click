"""Optional browser tests for both project duplication entry points."""

import os
import tempfile
import threading
import unittest

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server

import studio


class CloneBrowserTests(unittest.TestCase):
    def setUp(self):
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
        self.page = browser.new_page(viewport={"width": 1400, "height": 900})
        self.errors = []
        self.page.on("pageerror", lambda err: self.errors.append(str(err)))
        self.page.goto(f"http://127.0.0.1:{server.server_port}/")
        expect(self.page.locator("#title")).to_have_text("Red Signal")

    def test_duplicate_and_continue_editing(self):
        page = self.page
        js = page.evaluate
        source = js("project.id")
        js("localStorage.setItem(stageKey(project.id), 'saved scene')")
        page.click('[data-act="in"]')
        page.click('[data-shot="1"]')
        view = js("[lane, selected, pos, zoom]")
        # Start duplicating before the prompt debounce would normally save it.
        page.fill("#prompt", "The final unsaved change")
        page.click("#title")
        page.click('[data-act="cloneProject"]')
        expect(page.locator("#cloneName")).to_have_value("Red Signal (copy)")
        page.fill("#cloneName", "Version B")
        page.click("#cloneForm [type=submit]")
        expect(page.locator("#title")).to_have_text("Version B")
        self.assertNotEqual(js("project.id"), source)
        self.assertEqual(js("[lane, selected, pos, zoom]"), view)
        self.assertEqual(js("undo.length"), 0)
        self.assertEqual(js("localStorage.getItem(stageKey(project.id))"), "saved scene")
        js("localStorage.setItem(stageKey(project.id), 'other scene')")
        expect(page.locator("#prompt")).to_have_value("The final unsaved change")
        page.fill("#prompt", "Only in Version B")
        page.click(".projectNav")
        expect(page.locator(".gallery article")).to_have_count(2)
        page.click(f'[data-project="{source}"]')
        expect(page.locator("#title")).to_have_text("Red Signal")
        expect(page.locator("#prompt")).to_have_value("The final unsaved change")
        self.assertEqual(js("localStorage.getItem(stageKey(project.id))"), "saved scene")
        page.click(".projectNav")
        page.get_by_role("button", name="Duplicate Version B").click()
        expect(page.locator("#cloneName")).to_have_value("Version B (copy)")
        page.press("#cloneName", "Enter")
        expect(page.locator("#title")).to_have_text("Version B (copy)")
        expect(page.locator("#prompt")).to_have_value("Only in Version B")
        self.assertEqual(js("localStorage.getItem(stageKey(project.id))"), "other scene")
        page.reload()
        expect(page.locator("#title")).to_have_text("Version B (copy)")
        page.click(".projectNav")
        expect(page.locator(".gallery article")).to_have_count(3)
        self.assertEqual(self.errors, [])
