"""Verify selecting and saving a customised creative render from Export."""
import json
import os
import tempfile
import threading
import unittest
from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server
import studio


class CreativeBrowserTests(unittest.TestCase):
    def test_export_treatment_customise_and_queue(self):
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
        p.on("pageerror",lambda e:errors.append(str(e)))
        p.goto(f"http://127.0.0.1:{server.server_port}/")
        expect(p.locator("#title")).to_have_text("Red Signal")
        p.click('[data-act="export"]')
        expect(p.locator("#exportPreset")).to_have_value("clean")
        expect(p.locator("#exportPreset option")).to_have_count(7)
        p.select_option("#exportPreset","redline")
        expect(p.locator("#finishDescription")).to_contain_text("slit-scan")
        expect(p.locator("#finishStrength")).to_have_value("135")
        p.click("#customiseFinish")
        expect(p.locator("#exportPreset")).to_have_value("custom")
        expect(p.locator("#finishCustom")).to_be_visible()
        expect(p.locator("#fin_shake")).not_to_be_checked()
        expect(p.locator("#fin_engine")).to_have_value("redline")
        expect(p.locator("#fin_resolution")).to_have_value("1080p")
        expect(p.locator("#fin_grade")).to_have_value("redline")
        p.select_option("#fin_scan","fluid")
        expect(p.locator("#fin_scan")).to_have_value("fluid")
        p.uncheck("#fin_glitch")
        p.select_option("#fin_scan","columns")
        p.select_option("#fin_grade","warm")
        p.check("#fin_bassBoost")
        p.fill("#finishStrength","85")
        p.fill("#finishSeed","813")
        p.fill("#finishSeconds",".95")
        p.click("#submitJob")
        expect(p.locator("#progress")).to_be_visible()
        with app.store.db() as db:
            state=json.loads(db.execute("SELECT state FROM jobs WHERE kind='export'").fetchone()[0])
            style=state["exportStyle"]
            self.assertEqual(style["preset"],"custom")
            self.assertEqual(style["scan"],"columns")
            self.assertEqual(style["strength"],85)
            self.assertEqual(style["seed"],813)
            self.assertEqual(style["transitionSeconds"],.95)
            self.assertTrue(style["bassBoost"])
            self.assertFalse(style["glitch"])
            pstate=json.loads(db.execute("SELECT state FROM projects").fetchone()[0])
            self.assertEqual(pstate["exportStyle"],style)
        self.assertEqual(errors,[])
