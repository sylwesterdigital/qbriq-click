"""Offline xAI storyboard integration: exact model, price, resume and result placement."""
import tempfile
import unittest
from unittest.mock import patch, Mock
import time
import json

import media, model, storyboard, studio, worker, xai


class XaiStoryboardTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app=studio.create_app(tmp.name,False)
        self.store=self.app.store
        self.c=self.app.test_client()
        self.c.environ_base["HTTP_X_QBRIQ"]="studio"
        self.pid=self.c.get("/api/projects").json["items"][0]["id"]
        self.url="/api/projects/"+self.pid
        self.deny=patch("requests.request",side_effect=AssertionError("No external requests"))
        self.deny.start()
        self.addCleanup(self.deny.stop)

    def draft(self,name,quality="preview",continuity=False,refs=False):
        p=self.c.get(self.url).json
        state=p["state"]
        state["storyboard"]=dict(source=storyboard.music(state,{a["id"]:a for a in p["assets"]}),captions=[
            dict(start=0,end=3,text="Golden skies"),dict(start=18,end=20,text="Blue skies")],
            group=1,quality=quality,style="Cinematic",model=name,refs=refs,continuity=continuity)
        r=self.c.put(self.url,json=dict(state=state,revision=p["revision"]))
        self.assertEqual(r.status_code,200,r.json)
        return self.c.get(self.url).json["state"]["storyboard"]

    def queue(self,price,**kw):
        p=self.c.get(self.url).json
        return self.c.post(self.url+"/jobs",json=dict(id=model.uid(),kind="storyboard",revision=p["revision"],cents=price,**kw))

    def tick(self,jid):
        with self.store.db(True) as db:
            db.execute("UPDATE jobs SET due=0 WHERE id=?",(jid,))
        return worker.Worker(self.store).step()

    def test_model_prices_and_encrypted_key(self):
        d=self.draft(xai.VIDEO,refs=True,continuity=True)
        plan=storyboard.plan(d)
        self.assertEqual([p["seconds"] for p in plan],[15,3,14])
        self.assertEqual(storyboard.batch_price(d,plan),32*8)
        self.assertFalse(d["refs"])
        self.assertFalse(d["continuity"])
        self.assertEqual(self.queue(256).status_code,400)
        key="mock-xai-private-key"
        self.assertEqual(self.c.put("/api/xai-key",json={"token":key}).status_code,200)
        me=self.c.get("/api/me").json
        self.assertTrue(me["hasXaiKey"])
        self.assertFalse(me["hasKey"])
        self.assertNotIn(key,str(me))
        with self.store.db() as db:
            row=db.execute("SELECT token FROM provider_keys").fetchone()[0]
            self.assertNotIn(key.encode(),row)
            self.assertEqual(self.store.vault.decrypt(row),key.encode())
        self.assertEqual(self.queue(1).status_code,400)
        self.assertEqual(self.queue(256).status_code,202)
        self.assertEqual(self.c.put("/api/xai-key",json={"token":""}).status_code,409)

    def test_xai_async_video_resume_without_resubmission(self):
        self.draft(xai.LITE)
        self.c.put("/api/xai-key",json={"token":"mock-xai-private-key"})
        jid=self.queue(64).json["id"]
        submits=[]
        class Fake:
            def __init__(self,token): pass
            def prepare(self,m,prefer=None): return xai.API
            def submit(self,m,q,r,p,d):
                submits.append((m,q,r,d))
                return "request-"+str(len(submits))
            def poll(self,m,remote):
                return {"status":"done","video":{"url":"https://vidgen.x.ai/video.mp4"}}
            def download(self,url,path,m):
                # Tiny actual 15s video; FFmpeg ingestion is genuine.
                media.ff("-f","lavfi","-i","color=c=red:s=160x90:r=24","-t","15","-an",*media.CODEC,path)
        with patch("xai.Client",Fake):
            self.assertTrue(self.tick(jid))
            with patch.object(Fake,"download",side_effect=model.Problem("Download interrupted")):
                self.assertTrue(self.tick(jid))
            failed=self.c.get(self.url+"/jobs/"+jid+"/storyboard").json
            self.assertEqual(failed["status"],"failed")
            self.assertEqual(len(submits),1)
            resumed=self.queue(64,resume=jid)
            self.assertEqual(resumed.status_code,202,resumed.json)
            jid=resumed.json["id"]
            self.assertTrue(self.tick(jid))
            self.assertEqual(len(submits),1)
            for _ in range(4):self.assertTrue(self.tick(jid))
        result=self.c.get(self.url+"/jobs/"+jid+"/storyboard").json
        self.assertEqual(result["status"],"completed",result)
        self.assertEqual(len(submits),3)
        self.assertEqual([s[3] for s in submits],[15,3,14])
        assets={a["id"]:a for a in self.c.get(self.url).json["assets"]}
        self.assertTrue(all(assets[i]["kind"]=="video" for i in result["result"]["images"]))

    def test_xai_image_results(self):
        self._image_results(False)

    def test_xai_image_continuity_results(self):
        self._image_results(True)

    def test_xai_image_reference_results(self):
        self._image_results(False, refs=True)

    def test_xai_image_reference_and_continuity_results(self):
        self._image_results(True, refs=True)

    def _image_results(self, continuity, refs=False):
        draft = self.draft(xai.IMAGE,"hd",continuity=continuity,refs=refs)
        self.assertEqual(draft["refs"], refs)
        self.assertEqual(draft["continuity"], continuity)
        project = self.c.get(self.url).json
        assets = {a["id"]:a for a in project["assets"]}
        # Demo project intentionally contains two references even for text-only jobs.
        self.assertEqual(len(project["state"]["refs"]), 2)
        with self.store.db() as db:
            private_assets = model.mapping(db,self.pid)
        expected = tuple((self.store.files / private_assets[i]["file"]).read_bytes()
                         for i in project["state"]["refs"] if assets[i]["kind"] == "image") if refs else ()
        submissions = []
        self.c.put("/api/xai-key",json={"token":"mock-xai-private-key"})
        jid=self.queue(16).json["id"]
        class Fake:
            def __init__(self,token): pass
            def prepare(self,m,prefer=None): return xai.API
            def submit(self,m,q,r,p,d,standard=False,references=()):
                assert m==xai.IMAGE and q=="hd" and d is None and standard
                submissions.append(tuple(path.read_bytes() for path in references))
                return {"url":"https://imgen.x.ai/image.jpg"}
            def poll(self,m,remote):
                return {"status":"done","data":[{"url":"https://imgen.x.ai/image.jpg"}]}
            def download(self,url,path,m):
                path.write_bytes((model.BASE/"demo/0.jpg").read_bytes())
        with patch("xai.Client",Fake):
            for _ in range(4):self.assertTrue(self.tick(jid))
        data=self.c.get(self.url+"/jobs/"+jid+"/storyboard").json
        self.assertEqual(data["status"],"completed",data)
        self.assertEqual(len(data["result"]["images"]),2)
        with self.store.db() as db:
            generated = model.mapping(db,self.pid)[data["result"]["images"][0]]
        previous = (self.store.files / generated["file"]).read_bytes()
        self.assertEqual(submissions[0], expected)
        self.assertEqual(submissions[1], expected + ((previous,) if continuity else ()))

    def test_reference_edit_payload(self):
        from pathlib import Path
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "source.jpg"
            path.write_bytes(b"reference")
            client = xai.Client("test")
            with patch.object(client, "request", return_value={"data":[{"url":"https://media.x.ai/result.jpg"}]}) as request:
                for refs in ([path], [path, path]):
                    client.submit(xai.IMAGE, "hd", "9:16", "edit", references=refs)
                    self.assertEqual(request.call_args.args, ("POST", "/images/edits"))
                    body = request.call_args.kwargs["json"]
                    images = [body["image"]] if len(refs)==1 else body["images"]
                    self.assertEqual(len(images), len(refs))
                    self.assertEqual(images[0]["url"], "data:image/jpeg;base64,cmVmZXJlbmNl")

    def test_image_api_and_video_payload(self):
        self.deny.stop()
        response=Mock(status_code=200)
        response.json.return_value={"data":[{"url":"https://imgen.x.ai/image.jpg"}]}
        with patch("xai.requests.request",return_value=response) as req:
            client=xai.Client("mock")
            self.assertEqual(client.submit(xai.IMAGE,"preview","9:16","prompt"),{"url":"https://imgen.x.ai/image.jpg"})
            self.assertEqual(req.call_args.kwargs["json"],dict(model=xai.IMAGE,prompt="prompt",aspect_ratio="9:16",n=1,resolution="1k",quality="low",response_format="url"))
            response.json.return_value={"request_id":"mock-video-request"}
            client.submit(xai.VIDEO,"hd","16:9","prompt",10)
            self.assertEqual(req.call_args.kwargs["json"]["duration"],10)
            self.assertEqual(req.call_args.kwargs["json"]["resolution"],"720p")
            self.assertFalse(req.call_args.kwargs["json"]["generate_audio"])
            with self.assertRaises(model.Problem):
                client.download("http://127.0.0.1/file",None,xai.IMAGE)
        self.deny.start()


    def test_missing_model_stops_before_paid_submission(self):
        self.draft(xai.IMAGE)
        self.c.put("/api/xai-key",json={"token":"mock-xai-private-key"})
        jid=self.queue(8).json["id"]
        from test_provider_checks import Reply
        with patch("xai.requests.request",return_value=Reply({"models":[{"id":xai.LEGACY_IMAGE}]})) as req:
            self.assertTrue(self.tick(jid))
            self.assertEqual([c.args[0] for c in req.call_args_list],["GET","GET"])
        job=self.c.get(self.url+"/jobs/"+jid+"/storyboard").json
        self.assertEqual(job["status"],"failed")
        self.assertIn("not verified",job["message"])
        self.assertIn(xai.LEGACY_IMAGE,job["message"])
        self.assertIn("No generation submitted",job["message"])

    def test_exact_model_check_supports_legacy_host_and_aliases(self):
        from test_provider_checks import Reply
        self.c.put("/api/xai-key",json={"token":"mock-xai-private-key"})
        with patch("xai.requests.request",side_effect=[
                Reply({"models":[]}), Reply({"models":[{"id":"dated-image","aliases":[xai.IMAGE]}]})]) as req:
            r=self.c.post("/api/keys/xai/generation-test",json={"model":xai.IMAGE})
            self.assertEqual(r.status_code,200)
            self.assertEqual(r.json["state"],"ok")
            self.assertEqual(r.json["base"],xai.COMPAT_API)
            self.assertEqual([c.args for c in req.call_args_list],[
                ("GET",xai.API+"/image-generation-models"),("GET",xai.COMPAT_API+"/image-generation-models")])
            self.assertNotIn("mock-xai-private-key",str(r.json))

    def test_404_resume_standard_image_persists_result_and_does_not_resubmit(self):
        self.draft(xai.IMAGE)
        self.c.put("/api/xai-key",json={"token":"mock-xai-private-key"})
        jid=self.queue(8).json["id"]
        from test_provider_checks import Reply
        calls=[]
        image=(model.BASE/"demo/0.jpg").read_bytes()
        url="https://imgen.x.ai/test-image.jpg"
        fail_download=[True]
        def http(method, endpoint, **kw):
            calls.append((method,endpoint))
            if method=="GET" and endpoint.endswith("/image-generation-models"):
                return Reply({"models":[{"id":xai.IMAGE}]})
            if method=="POST":
                reply=Mock()
                if endpoint.startswith(xai.API):
                    reply.status_code=404
                    reply.json.return_value={"error":"not-found; mock-xai-private-key"}
                else:
                    self.assertEqual(endpoint,xai.COMPAT_API+"/images/generations")
                    self.assertNotIn("deferred",kw["json"])
                    self.assertEqual(kw["json"]["response_format"],"url")
                    reply.status_code=200
                    reply.json.return_value={"data":[{"url":url}]}
                return reply
            self.assertEqual(endpoint,url)
            self.assertNotIn("headers",kw)
            if fail_download[0]:
                return Reply({},status=503)
            return Reply(raw=image)
        with patch("xai.requests.request",side_effect=http):
            self.assertTrue(self.tick(jid))
            failed=self.c.get(self.url+"/jobs/"+jid+"/storyboard").json
            self.assertEqual(failed["status"],"failed")
            self.assertIn("POST api.grok.com/v1/images/generations",failed["message"])
            self.assertNotIn("mock-xai-private-key",failed["message"])
            self.assertEqual(sum(m=="POST" for m,u in calls),1)
            # Exact v0.2.18 failure shape: no recorded endpoint, generic message.
            with self.store.db(True) as db:
                old=json.loads(db.execute("SELECT state FROM jobs WHERE id=?",(jid,)).fetchone()[0])
                old["storyboardTask"].pop("xaiBase",None)
                db.execute("UPDATE jobs SET state=?,message=? WHERE id=?",
                           (json.dumps(old),"xAI HTTP 404 · Request rejected. Check xAI Console.",jid))
            r=self.queue(8,resume=jid)
            self.assertEqual(r.status_code,202,r.json)
            jid=r.json["id"]
            self.assertTrue(self.tick(jid)) # accepted standard result persisted
            self.assertTrue(self.tick(jid)) # download failure
            failed=self.c.get(self.url+"/jobs/"+jid+"/storyboard").json
            self.assertEqual(failed["status"],"failed")
            self.assertEqual(sum(m=="POST" for m,u in calls),2)
            fail_download[0]=False
            r=self.queue(8,resume=jid)
            self.assertEqual(r.status_code,202,r.json)
            jid=r.json["id"]
            self.assertTrue(self.tick(jid)) # saved URL, no additional POST
            self.assertEqual(sum(m=="POST" for m,u in calls),2)
            self.assertTrue(self.tick(jid)) # second scene submits
            self.assertTrue(self.tick(jid))
            self.assertEqual(sum(m=="POST" for m,u in calls),3)
            final=self.c.get(self.url+"/jobs/"+jid+"/storyboard").json
            self.assertEqual(final["status"],"completed")
            self.assertEqual(len(final["result"]["images"]),2)

    def test_original_image_model_has_verified_lower_cost(self):
        self.draft(xai.LEGACY_IMAGE,"hd")
        self.c.put("/api/xai-key",json={"token":"mock-xai-private-key"})
        self.assertEqual(self.queue(4).status_code,202)
        reply=Mock(status_code=200)
        reply.json.return_value={"data":[{"url":"https://imgen.x.ai/image.jpg"}]}
        with patch("xai.requests.request",return_value=reply) as req:
            xai.Client("mock").submit(xai.LEGACY_IMAGE,"hd","16:9","prompt")
            self.assertNotIn("quality",req.call_args.kwargs["json"])
            self.assertEqual(req.call_args.kwargs["json"]["resolution"],"2k")
