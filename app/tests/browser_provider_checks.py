"""Workspace connection diagnostics work with stored and unsaved credentials."""
import os
import tempfile
import threading
import unittest
from unittest.mock import patch

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server

import studio
import provider_checks as pc
from test_provider_checks import ACCOUNT, CATALOG, Reply, META_KEY, XAI_KEY, MANAGEMENT_KEY, TEAM


class ProviderBrowserTests(unittest.TestCase):
    def test_workspace_diagnostics(self):
        def response(method, url, **kwargs):
            self.assertEqual(method, "GET")
            if url == pc.META + "/models":
                if kwargs["headers"]["Authorization"] == "Bearer rejected-candidate":
                    return Reply({}, 401)
                return Reply({"data": [{"id": "muse-video-2"}]}, headers={"x-ratelimit-remaining-tokens": "42"})
            if url == pc.XAI + "/api-key":
                return Reply(ACCOUNT)
            if url == pc.XAI + "/models":
                return Reply(CATALOG)
            if url == pc.MANAGEMENT + "/billing/teams/" + TEAM + "/prepaid/balance":
                self.assertEqual(kwargs["headers"]["Authorization"], "Bearer " + MANAGEMENT_KEY)
                return Reply({"total": {"val": "-172"}})
            raise AssertionError("Unexpected provider URL")
        with tempfile.TemporaryDirectory() as tmp, patch("provider_checks.requests.request", side_effect=response):
            server = make_server("127.0.0.1", 0, studio.create_app(tmp, False), threaded=True)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(executable_path=os.getenv("QBRIQ_TEST_CHROMIUM"))
                    page = browser.new_page(viewport={"width": 1280, "height": 900})
                    errors = []
                    page.on("pageerror", lambda e: errors.append(str(e)))
                    page.goto(f"http://127.0.0.1:{server.server_port}/")
                    expect(page.locator("#title")).to_have_text("Red Signal")
                    page.click("#storageInfo")
                    page.locator(".providerCard > summary").nth(0).click()
                    expect(page.locator("#metaTest")).to_be_disabled()
                    page.fill("#key", META_KEY)
                    page.click("#metaTest")
                    expect(page.locator("#metaTestResult")).to_contain_text("Entered key (not saved)")
                    expect(page.locator("#metaTestResult")).to_contain_text("42 remaining")
                    page.click("#metaTestResult summary")
                    expect(page.locator("#metaTestResult li")).to_have_text("muse-video-2")
                    expect(page.locator(".providerCard > summary").nth(0)).to_contain_text("Not connected")
                    page.evaluate("window.originalWorkspace = document.querySelector('.workspaceCompact')")
                    page.click("#keyForm button.primary")
                    expect(page.locator("#key")).to_have_value("")
                    expect(page.locator("#modal")).to_be_visible()
                    self.assertTrue(page.evaluate("window.originalWorkspace === document.querySelector('.workspaceCompact')"))
                    page.click("#metaTest")
                    expect(page.locator("#metaTestResult")).to_contain_text("Saved key")
                    page.fill("#key", "rejected-candidate")
                    expect(page.locator("#metaTestResult")).to_be_hidden()
                    page.click("#metaTest")
                    expect(page.locator("#metaTestResult")).to_contain_text("HTTP 401")
                    page.fill("#key", "")
                    page.locator(".providerCard > summary").nth(1).click()
                    page.fill("#xaiKey", XAI_KEY)
                    page.click("#xaiKeyForm button.primary")
                    expect(page.locator("#xaiKey")).to_have_value("")
                    expect(page.locator("#modal")).to_be_visible()
                    self.assertTrue(page.evaluate("window.originalWorkspace === document.querySelector('.workspaceCompact')"))
                    page.click("#xaiTest")
                    expect(page.locator("#xaiTestResult")).to_contain_text("2 models returned")
                    expect(page.locator("#xaiTestResult")).to_contain_text("Key: Enabled")
                    page.click("#xaiKeyForm .providerBilling summary")
                    page.fill("#xaiManagementKey", MANAGEMENT_KEY)
                    page.click("#xaiBalanceTest")
                    expect(page.locator("#xaiBalanceResult")).to_contain_text("$1.72")
                    expect(page.locator("#xaiManagementKey")).to_have_value("")
                    page.set_viewport_size({"width": 390, "height": 844})
                    self.assertTrue(page.evaluate("modal.scrollWidth <= modal.clientWidth + 1"))
                    self.assertFalse(errors, errors)
                    browser.close()
            finally:
                server.shutdown()
                thread.join()
                server.server_close()
