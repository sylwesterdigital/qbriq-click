"""Offline xAI storyboard integration: exact model, price, resume and result placement."""
import tempfile
import unittest
from unittest.mock import patch, Mock
import time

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

    def draft(self,name,quality="preview"):
        p=self.c.get(self.url).json
        state=p["state"]
        state["storyboard"]=dict(source=storyboard.music(state,{a["id"]:a for a in p["assets"]}),captions=[
            dict(start=0,end=3,text="Golden skies"),dict(start=18,end=20,text="Blue skies")],
            group=1,quality=quality,style="Cinematic",model=name,refs=True,continuity=True)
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
        d=self.draft(xai.VIDEO)
        plan=storyboard.plan(d)
        self.assertEqual([p["seconds"] for p in plan],[15,3,14])
        self.assertEqual(storyboard.batch_price(d,plan),32*8)
        self.assertFalse(d["refs"])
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
        self.draft(xai.IMAGE,"hd")
        self.c.put("/api/xai-key",json={"token":"mock-xai-private-key"})
        jid=self.queue(16).json["id"]
        class Fake:
            def __init__(self,token): pass
            def submit(self,m,q,r,p,d):
                assert m==xai.IMAGE and q=="hd" and d is None
                return "image-request"
            def poll(self,m,remote):
                return {"status":"done","data":[{"url":"https://imgen.x.ai/image.jpg"}]}
            def download(self,url,path,m):
                path.write_bytes((model.BASE/"demo/0.jpg").read_bytes())
        with patch("xai.Client",Fake):
            for _ in range(4):self.assertTrue(self.tick(jid))
        data=self.c.get(self.url+"/jobs/"+jid+"/storyboard").json
        self.assertEqual(data["status"],"completed",data)
        self.assertEqual(len(data["result"]["images"]),2)

    def test_image_api_and_video_payload(self):
        self.deny.stop()
        response=Mock(status_code=200)
        response.json.return_value={"request_id":"r1"}
        with patch("xai.requests.request",return_value=response) as req:
            client=xai.Client("mock")
            self.assertEqual(client.submit(xai.IMAGE,"preview","9:16","prompt"),"r1")
            self.assertEqual(req.call_args.kwargs["json"],dict(model=xai.IMAGE,prompt="prompt",aspect_ratio="9:16",n=1,resolution="1k",quality="low",deferred=True))
            client.submit(xai.VIDEO,"hd","16:9","prompt",10)
            self.assertEqual(req.call_args.kwargs["json"]["duration"],10)
            self.assertEqual(req.call_args.kwargs["json"]["resolution"],"720p")
            self.assertFalse(req.call_args.kwargs["json"]["generate_audio"])
            with self.assertRaises(model.Problem):
                client.download("http://127.0.0.1/file",None,xai.IMAGE)
        self.deny.start()
