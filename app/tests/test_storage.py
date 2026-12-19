"""Workspace quota is independent of disk availability and does not expose server capacity."""
import io
import os
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import model
import media
import studio


class StorageTests(unittest.TestCase):
    def test_quota_defaults_and_override(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(os.environ, {}, clear=True):
            self.assertEqual(model.Store(root, False).limit, 20 * 1024**3)
            self.assertEqual(model.Store(root, True).limit, 2 * 1024**3)
            with patch.dict(os.environ, {"QBRIQ_QUOTA_MB": "4096", "QBRIQ_PUBLIC": "1"}):
                self.assertEqual(model.Store(root).limit, 4 * 1024**3)
                self.assertEqual(model.Store(root, False).limit, 4 * 1024**3)

    def test_diagnostics_and_rejection(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(os.environ, {"QBRIQ_QUOTA_MB":"20480"}):
            app=studio.create_app(root,False)
            c=app.test_client()
            c.environ_base["HTTP_X_QBRIQ"]="studio"
            pid=c.get("/api/projects").json["items"][0]["id"]
            me=c.get("/api/me").json
            self.assertEqual(me["limit"],20*1024**3)
            self.assertGreater(me["diskFree"],0)
            with patch.object(app.store,"limit",me["used"]):
                response=c.post(f"/api/projects/{pid}/jobs",json=dict(id=model.uid(),revision=0,kind="export"))
                self.assertEqual(response.status_code,413)
                self.assertIn("Workspace media quota exceeded",response.json["error"])
                self.assertIn("QBRIQ_QUOTA_MB",response.json["error"])
            with patch("model.shutil.disk_usage") as usage:
                usage.return_value.free=0
                self.assertTrue(c.get("/api/me").json["diskLow"])
                response=c.post(f"/api/projects/{pid}/media",data={"file":(io.BytesIO(b"test"),"image.jpg")})
                self.assertEqual(response.status_code,503)
                self.assertIn("Physical disk space",response.json["error"])
            app.store.public=True
            self.assertNotIn("diskFree",c.get("/api/me").json)

    def test_ffmpeg_disk_error_is_specific(self):
        with patch("media.subprocess.run", side_effect=subprocess.CalledProcessError(1, ["ffmpeg"], stderr=b"No space left on device")):
            with self.assertRaisesRegex(media.MediaError, "Physical disk or filesystem quota"):
                media.run(["ffmpeg"])
