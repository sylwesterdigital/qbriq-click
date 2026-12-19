"""Protect a finished local MP4 even when quota changes after rendering."""
import tempfile
import unittest
from unittest.mock import patch

import media
import model
import studio
import worker


class ExportRecoveryTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app=studio.create_app(tmp.name,False)
        self.store=self.app.store
        self.client=self.app.test_client()
        self.client.environ_base["HTTP_X_QBRIQ"]="studio"
        self.pid=self.client.get("/api/projects").json["items"][0]["id"]
        self.url="/api/projects/"+self.pid
        self.state=self.client.get(self.url).json["state"]
        self.state["shots"]=self.state["shots"][:2]
        for shot in self.state["shots"]:
            shot["duration"]=.5
        self.assertEqual(self.client.put(self.url,json={"state":self.state,"revision":0}).status_code,200)
        self.used=self.client.get("/api/me").json["used"]
        self.worker=worker.Worker(self.store)
        deny=patch("requests.request",side_effect=AssertionError("Export must not call Meta"))
        deny.start()
        self.addCleanup(deny.stop)

    def enqueue(self):
        self.jid=model.uid()
        return self.client.post(self.url+"/jobs",json=dict(id=self.jid,revision=1,kind="export"))

    def job(self):
        return next(j for j in self.client.get(self.url+"/jobs").json["items"] if j["id"]==self.jid)

    def retry(self):
        return self.client.post(self.url+"/jobs/"+self.jid+"/retry-export",json={})

    def test_preflight_estimates_before_queue_and_worker(self):
        with patch.object(self.store,"limit",self.used+1024):
            r=self.enqueue()
            self.assertEqual(r.status_code,413)
            self.assertIn("Export not started",r.json["error"])
            self.assertIn("working space",r.json["error"])
        with patch("model.shutil.disk_usage") as space:
            space.return_value.free=model.DISK_RESERVE+1024
            r=self.enqueue()
            self.assertEqual(r.status_code,503)
            self.assertIn("Export not started",r.json["error"])
        self.assertEqual(self.enqueue().status_code,202)
        with patch.object(self.store,"limit",self.used+1024), patch("media.render") as render:
            self.assertTrue(self.worker.step())
            render.assert_not_called()
        self.assertIn("Export not started",self.job()["message"])
        self.assertEqual(self.job()["retained"],0)
        self.assertEqual(self.retry().status_code,202)
        self.assertTrue(self.worker.step())
        self.assertEqual(self.job()["status"],"completed")

    def test_rendered_mp4_survives_quota_import_failure_and_retries_without_rendering(self):
        self.assertEqual(self.enqueue().status_code,202)
        original=media.render
        limit=self.store.limit
        def render_then_quota(*args,**kwargs):
            original(*args,**kwargs)
            self.store.limit=self.used
        with patch("media.render",side_effect=render_then_quota):
            self.assertTrue(self.worker.step())
        path=self.store.finished_export(self.jid)
        self.assertTrue(path.is_file())
        content=path.read_bytes()
        self.assertEqual(self.job()["retained"],len(content))
        self.assertIn("MP4 rendered successfully and kept",self.job()["message"])
        url=self.url+"/jobs/"+self.jid+"/download"
        response=self.client.get(url)
        self.assertEqual(response.data,content)
        response.close()
        self.assertEqual(self.retry().status_code,413)
        self.store.limit=limit
        self.assertEqual(self.client.get("/api/me").json["retained"],len(content))
        other=self.app.test_client()
        other.environ_base["HTTP_X_QBRIQ"]="studio"
        other.post("/api/auth/register",json={"login":"different","password":"different-password"})
        self.assertEqual(other.get(url).status_code,404)
        self.assertEqual(other.post(self.url+"/jobs/"+self.jid+"/retry-export",json={}).status_code,404)
        self.assertEqual(self.client.post(self.url+"/jobs",json=dict(id=model.uid(),revision=1,kind="export")).status_code,409)
        self.assertEqual(self.retry().status_code,202)
        with patch("media.render",side_effect=AssertionError("Already rendered")), patch("model.Store.require_space",side_effect=model.Problem("Quota changed",413)):
            self.assertTrue(self.worker.step())
        self.assertEqual(path.read_bytes(),content)
        self.assertEqual(self.retry().status_code,202)
        # Fail *after* the hard-linked input has been moved into the media directory.
        real_add=worker.media_add
        with patch("media.render",side_effect=AssertionError("Already rendered")), patch("worker.media_add",side_effect=RuntimeError("test import failure")):
            self.assertTrue(self.worker.step())
        self.assertEqual(path.read_bytes(),content)
        self.assertEqual(self.retry().status_code,202)
        with patch("media.render",side_effect=AssertionError("Already rendered")):
            self.assertTrue(worker.Worker(self.store).step())
        job=self.job()
        self.assertEqual(job["status"],"completed",job)
        self.assertFalse(path.exists())
        self.assertEqual((self.store.files/(job["output"]+".mp4")).read_bytes(),content)
        self.assertEqual(self.client.get("/api/me").json["retained"],0)
        self.assertEqual(self.client.get(url).status_code,404)

    def test_discard_and_project_delete_retained_output(self):
        self.assertEqual(self.enqueue().status_code,202)
        path=self.store.finished_export(self.jid)
        path.write_bytes(b"fixture")
        self.worker.change(self.jid,status="failed",message="fixture")
        self.assertEqual(self.client.delete(self.url+"/jobs/"+self.jid+"/retained",json={}).status_code,200)
        self.assertFalse(path.exists())
        path.write_bytes(b"fixture")
        self.assertEqual(self.client.delete(self.url,json={"name":"Red Signal"}).status_code,200)
        self.assertFalse(path.exists())
