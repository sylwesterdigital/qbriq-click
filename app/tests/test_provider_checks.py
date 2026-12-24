"""Read-only API diagnostics; all provider traffic is mocked."""
import json
import tempfile
import unittest
from unittest.mock import patch

import requests
import provider_checks as pc
import studio

TEAM = "a93609eb-4209-4e39-9cdd-3df939725ac0"
META_KEY = "meta-test-key-123456"
XAI_KEY = "xai-test-key-123456"
MANAGEMENT_KEY = "management-test-key-123456"
ACCOUNT = {"team_id": TEAM, "api_key_blocked": False,
           "api_key_disabled": False, "team_blocked": False}
CATALOG = {"data": [{"id": "grok-imagine-video-1.5"}, {"id": "grok-imagine-image-2.0"}]}


class Reply:
    def __init__(self, data=None, status=200, headers=None, raw=None):
        self.status_code = status
        self.headers = headers or {}
        self.raw = json.dumps(data).encode() if raw is None else raw

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        pass

    def iter_content(self, size):
        yield self.raw


class ProviderTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = studio.create_app(tmp.name, False)
        self.c = self.app.test_client()
        self.c.environ_base["HTTP_X_QBRIQ"] = "studio"
        self.c.get("/api/me")
        self.assertEqual(self.c.put("/api/key", json={"token": META_KEY}).status_code, 200)
        self.assertEqual(self.c.put("/api/xai-key", json={"token": XAI_KEY}).status_code, 200)
        self.calls = patch("provider_checks.requests.request")
        self.http = self.calls.start()
        self.addCleanup(self.calls.stop)

    def call(self, name, payload=None):
        r = self.c.post("/api/keys/" + name, json=payload or {})
        self.assertEqual(r.status_code, 200, r.json)
        return r.json

    def expect_get(self, i, url, key):
        args, kw = self.http.call_args_list[i]
        self.assertEqual(args, ("GET", url))
        self.assertEqual(kw["headers"]["Authorization"], "Bearer " + key)
        self.assertFalse(kw["allow_redirects"])
        self.assertTrue(kw["stream"])
        self.assertIn("timeout", kw)

    def test_meta_catalog_rates_and_saved_key(self):
        self.http.return_value = Reply({"data": [{"id": "muse-video-2"}, {"id": "muse-image"},
                                                {"id": META_KEY}, {"id": "<script>"}]},
                                       headers={"x-ratelimit-remaining-tokens": "42",
                                                "x-ratelimit-limit-requests": "100"})
        result = self.call("meta/test")
        self.assertEqual(result["state"], "ok")
        self.assertEqual(result["source"], "saved")
        self.assertEqual(result["models"], ["muse-image", "muse-video-2"])
        self.assertEqual(result["rateLimits"]["x-ratelimit-remaining-tokens"], 42)
        self.assertNotIn(META_KEY, json.dumps(result))
        self.expect_get(0, pc.META + "/models", META_KEY)
        self.assertEqual(self.http.call_count, 1)

    def test_openai_saved_key(self):
        self.assertEqual(self.c.put("/api/openai-key", json={"token": "openai-test-key"}).status_code, 200)
        self.http.return_value = Reply({"data": [{"id": "gpt-image-2.5-flare"}]})
        result = self.call("openai/test")
        self.assertEqual(result["state"], "ok")
        self.expect_get(0, "https://api.openai.com/v1/models", "openai-test-key")

    def test_openai_interactive_save_rejects_401_without_replacing_key(self):
        old="openai-test-key"
        self.assertEqual(self.c.put("/api/openai-key",json={"token":old}).status_code,200)
        self.http.return_value=Reply({"error":{"code":"invalid_api_key","message":"new-secret-key"}},401,
                                     {"x-request-id":"req_test_auth"})
        rejected=self.c.put("/api/openai-key",json={"token":"new-secret-key","validate":True})
        self.assertEqual(rejected.status_code,400)
        self.assertIn("invalid_api_key",rejected.json["error"])
        self.assertNotIn("new-secret-key",rejected.json["error"])
        self.http.return_value=Reply({"id":"gpt-image-2.5-flare"})
        result=self.call("openai/generation-test",{"model":"gpt-image-2.5-flare"})
        self.assertEqual(result["state"],"ok")
        self.expect_get(1,"https://api.openai.com/v1/models/gpt-image-2.5-flare",old)
        self.http.return_value=Reply({"data":[{"id":"gpt-image-2.5-flare"}]})
        saved=self.c.put("/api/openai-key",json={"token":"new-valid-key","validate":True})
        self.assertEqual(saved.status_code,200)
        self.assertEqual(saved.json["validation"]["state"],"ok")
        self.expect_get(2,"https://api.openai.com/v1/models","new-valid-key")

    def test_candidate_does_not_replace_saved(self):
        self.http.return_value = Reply(CATALOG)
        self.assertEqual(self.call("meta/test", {"token": "new-candidate-key"})["source"], "entered")
        self.call("meta/test")
        self.expect_get(0, pc.META + "/models", "new-candidate-key")
        self.expect_get(1, pc.META + "/models", META_KEY)

    def test_rejections_and_timeout_never_echo_upstream(self):
        for code in (401, 402, 403, 429, 500, 302):
            self.http.return_value = Reply({"error": META_KEY}, status=code)
            result = self.call("meta/test")
            self.assertEqual(result["state"], "error")
            self.assertEqual(result["checks"][0]["http"], code)
            self.assertNotIn(META_KEY, json.dumps(result))
        self.http.side_effect = requests.Timeout(META_KEY)
        result = self.call("meta/test")
        self.assertIn("timed out", result["message"])
        self.assertNotIn(META_KEY, json.dumps(result))

    def test_invalid_json_and_empty_models(self):
        for reply, expected in [(Reply(raw=b"not JSON"), "error"), (Reply({}), "error"),
                                (Reply({"data": []}), "limited")]:
            self.http.return_value = reply
            self.assertEqual(self.call("meta/test")["state"], expected)

    def test_xai_account_and_catalog(self):
        self.http.side_effect = [Reply(ACCOUNT), Reply(CATALOG)]
        result = self.call("xai/test")
        self.assertEqual(result["state"], "ok")
        self.assertEqual(result["modelCount"], 2)
        self.assertEqual(result["account"]["teamId"], TEAM)
        self.assertFalse(result["account"]["keyBlocked"])
        self.expect_get(0, pc.XAI + "/api-key", XAI_KEY)
        self.expect_get(1, pc.XAI + "/models", XAI_KEY)
        self.assertEqual(self.http.call_count, 2)

    def test_xai_blocked_and_partial(self):
        self.http.side_effect = [Reply(dict(ACCOUNT, api_key_blocked=True)), Reply(CATALOG),
                                 Reply({}, 403), Reply(CATALOG),
                                 Reply(ACCOUNT), Reply({}, 403)]
        self.assertEqual(self.call("xai/test")["state"], "error")
        self.assertEqual(self.call("xai/test")["state"], "limited")
        self.assertEqual(self.call("xai/test")["state"], "limited")

    def test_balance_uses_separate_key_and_signed_ledger(self):
        self.http.side_effect = [response for value in ("-172", "0", "25") for response
                                 in (Reply(ACCOUNT), Reply({"total": {"val": value}}))]
        for i, expected in enumerate((172, 0, 0)):
            result = self.call("xai/balance", {"managementKey": MANAGEMENT_KEY})
            self.assertEqual(result["state"], "ok")
            self.assertEqual(result["creditCents"], expected)
            self.assertNotIn(MANAGEMENT_KEY, json.dumps(result))
            self.expect_get(2*i, pc.XAI + "/api-key", XAI_KEY)
            self.expect_get(2*i+1, pc.MANAGEMENT + "/billing/teams/" + TEAM + "/prepaid/balance", MANAGEMENT_KEY)
        with self.app.store.db() as db:
            rows = db.execute("SELECT provider,token FROM provider_keys").fetchall()
            self.assertEqual(len(rows), 1)
            self.assertEqual(self.app.store.vault.decrypt(rows[0]["token"]).decode(), XAI_KEY)

    def test_balance_failure_does_not_invent_credit(self):
        self.http.side_effect = [Reply(ACCOUNT), Reply({}, 403), Reply(ACCOUNT), Reply({"total": {}})]
        for _ in range(2):
            result = self.call("xai/balance", {"managementKey": MANAGEMENT_KEY})
            self.assertEqual(result["state"], "error")
            self.assertNotIn("creditCents", result)

    def test_unknown_provider_missing_and_same_key(self):
        self.assertEqual(self.c.post("/api/keys/unknown/test", json={}).status_code, 404)
        self.assertEqual(self.c.post("/api/keys/xai/balance", json={"managementKey": XAI_KEY}).status_code, 400)
        self.c.put("/api/key", json={"token": ""})
        self.assertEqual(self.c.post("/api/keys/meta/test", json={}).status_code, 400)
        self.assertEqual(self.c.post("/api/keys/meta/test", json={"token": "bad key"}).status_code, 400)
        self.http.assert_not_called()

    def test_csrf_unauthenticated_and_cross_origin(self):
        self.assertEqual(self.c.post("/api/keys/meta/test", json={}, headers={"Sec-Fetch-Site": "cross-site"}).status_code, 403)
        self.assertEqual(self.c.post("/api/keys/meta/test", json={}, headers={"X-Qbriq": ""}).status_code, 403)
        self.c.post("/api/logout", json={})
        self.assertEqual(self.c.post("/api/keys/meta/test", json={}).status_code, 401)
        self.http.assert_not_called()
