"""Offline lyrics-to-storyboard integration, validation and paid-call safety."""
import json
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import media
import model
import storyboard
import studio
import worker


class StoryboardTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = studio.create_app(tmp.name, False)
        self.store = self.app.store
        self.c = self.app.test_client()
        self.c.environ_base["HTTP_X_QBRIQ"] = "studio"
        self.pid = self.c.get("/api/projects").json["items"][0]["id"]
        self.url = "/api/projects/" + self.pid
        self.c.put("/api/key", json={"token": "mock-key-for-storyboard-only"})
        deny = patch("requests.request", side_effect=AssertionError("Unexpected external request"))
        deny.start()
        self.addCleanup(deny.stop)

    def project(self):
        return self.c.get(self.url).json

    def queue(self, kind, cents=None, **extra):
        return self.c.post(self.url+"/jobs", json=dict(kind=kind, id=model.uid(),
                           revision=self.project()["revision"], cents=cents, **extra))

    def result(self, jid):
        r=self.c.get(self.url+"/jobs/"+jid+"/storyboard")
        self.assertEqual(r.status_code, 200, r.json)
        return r.json

    def save_draft(self, rows, group=1, quality="preview", refs=False, continuity=True):
        p=self.project()
        state=p["state"]
        assets={a["id"]:a for a in p["assets"]}
        source=storyboard.music(state, assets)
        state["storyboard"]=dict(source=source,captions=rows,group=group,quality=quality,
                                  style="Amber cinematic skies",refs=refs,continuity=continuity)
        r=self.c.put(self.url,json=dict(state=state,revision=p["revision"]))
        self.assertEqual(r.status_code,200,r.json)
        return self.project()["state"]

    def test_local_caption_no_meta(self):
        with self.store.db(True) as db:
            db.execute("UPDATE users SET token=NULL")
        r=self.queue("caption",0,engine="whisper",language="pl")
        self.assertEqual(r.status_code,202,r.json)
        with patch("storyboard.whisper_transcribe",return_value=[dict(startMs=1000,endMs=2000,transcript="Dzień dobry")]) as transcribe:
            w=worker.Worker(self.store,lambda token: self.fail("Meta client invoked"))
            self.assertTrue(w.step())
            self.assertEqual(transcribe.call_args.args[2],"pl")
        result=self.result(r.json["id"])
        self.assertEqual(result["status"],"completed")
        self.assertEqual(result["result"]["captions"][0]["text"],"Dzień dobry")
        job=next(j for j in self.c.get(self.url+"/jobs").json["items"] if j["id"]==r.json["id"])
        self.assertEqual((job["engine"],job["captionParts"],job["captionTotal"],job["captionCount"]),("whisper",1,1,1))

    def test_single_caption_plan_and_price(self):
        self.save_draft([dict(start=2,end=4,text="First"),dict(start=8,end=11,text="Second")],group=2)
        r=self.queue("storyboard",1,captionIndex=1)
        self.assertEqual(r.status_code,202,r.json)
        result=self.result(r.json["id"])
        self.assertEqual(result["plan"],[dict(start=8,duration=3,text="Second",singleCaption=1)])

    def test_transcription_correction_and_full_cut(self):
        outer=self
        class Fake:
            def __init__(self, token):
                pass
            def transcribe(self, path):
                with wave.open(str(path)) as f:
                    outer.assertEqual((f.getnchannels(),f.getframerate(),f.getsampwidth()),(1,16000,2))
                    outer.assertAlmostEqual(f.getnframes()/16000,32,places=2)
                return {"turns":[{"startMs":2500,"endMs":4000,"transcript":"Gold sky"},
                                 {"startMs":8000,"endMs":10000,"transcript":"Violet see"},
                                 {"startMs":14000,"endMs":17000,"transcript":"Go home"}]}
            def correct_lyrics(self, rows, lyrics):
                outer.assertEqual(lyrics,"Golden sky\nViolet sea\nGo home")
                outer.assertEqual(rows[1]["start"],8)
                return ["Golden sky","Violet sea","Go home"]
            def upload(self, path):
                outer.assertTrue(path.is_file())
                return "file-"+path.stem
            def generate_image(self,prompt,size,owner,images,dest):
                outer.assertEqual(size,"768x432")
                outer.assertIn("Amber cinematic skies",prompt)
                # Existing visual references + previous image (when available).
                outer.assertIn("@Image1", prompt)
                if "scene 2 of" in prompt:
                    outer.assertEqual(len(images),3)
                media.ff("-i", model.BASE/"demo/0.jpg", "-frames:v",1,dest)
        w=worker.Worker(self.store,Fake)
        r=self.queue("caption",0)
        self.assertEqual(r.status_code,400)
        r=self.queue("caption",1)
        self.assertEqual(r.status_code,202,r.json)
        self.assertTrue(w.step())
        result=self.result(r.json["id"])
        self.assertEqual(result["status"],"completed")
        rows=result["result"]["captions"]
        self.assertEqual(rows[0]["start"],2.5)
        self.assertEqual(rows[1]["end"],10)
        self.save_draft(rows,group=2,refs=True)
        r=self.queue("align",lyrics="Golden sky\nViolet sea\nGo home")
        self.assertEqual(r.status_code,202,r.json)
        self.assertTrue(w.step())
        aligned=self.result(r.json["id"])["result"]["captions"]
        self.assertEqual([c["text"] for c in aligned],["Golden sky","Violet sea","Go home"])
        self.assertEqual([c["start"] for c in aligned],[2.5,8,14])
        self.save_draft(aligned,group=2,refs=True)
        self.assertEqual(self.queue("storyboard",1).status_code,400)
        r=self.queue("storyboard",2)
        self.assertEqual(r.status_code,202,r.json)
        jid=r.json["id"]
        self.assertTrue(w.step())
        first=self.result(jid)
        self.assertEqual(first["status"],"waiting")
        self.assertEqual(len(first["result"]["images"]),1)
        self.assertTrue(w.step())
        board=self.result(jid)
        self.assertEqual(board["status"],"completed",board)
        self.assertEqual([p["duration"] for p in board["plan"]],[14,18])
        self.assertEqual(len(board["result"]["images"]),2)
        self.assertFalse(w.step())
        p=self.project()
        p["state"]["shots"]=[dict(id=i,start=0,duration=scene["duration"])
                             for i,scene in zip(board["result"]["images"],board["plan"])]
        p["state"]["timelineRef"]={"start":24,"frames":240}
        self.assertEqual(self.c.put(self.url,json=dict(state=p["state"],revision=p["revision"])).status_code,200)
        # All generated images and caption source IDs survive duplication.
        p=self.project()
        dup=self.c.post(self.url+"/clone",json=dict(name="Story copy",revision=p["revision"]))
        self.assertEqual(dup.status_code,201,dup.json)
        copy=self.c.get("/api/projects/"+dup.json["id"]).json
        self.assertNotEqual(copy["state"]["storyboard"]["source"][0]["id"],p["state"]["storyboard"]["source"][0]["id"])
        copy_job=next(j for j in copy["jobs"] if j["kind"]=="storyboard")
        data=self.c.get("/api/projects/"+dup.json["id"]+"/jobs/"+copy_job["id"]+"/storyboard").json
        self.assertEqual(data["result"]["images"],[s["id"] for s in copy["state"]["shots"]])
        # The timeline is made of ordinary stills, and renders with the untouched score.
        with tempfile.TemporaryDirectory(dir=self.store.root) as tmp:
            assets={a["id"]:a for a in p["assets"]}
            out=Path(tmp)/"reference.mp4"
            media.render(p["state"],assets,self.store.files,out,lambda *_:None,window=p["state"]["timelineRef"])
            media.validate_muse_frames(out,240)
            self.assertTrue(media.probe(out)[1])

    def test_failed_batch_resume_without_duplicate_images(self):
        self.save_draft([dict(start=1,end=2,text="One"),dict(start=4,end=6,text="Two")],continuity=False)
        calls=[]
        class Fake:
            def __init__(self,token):
                pass
            def generate_image(self,prompt,size,owner,images,dest):
                calls.append(prompt)
                if len(calls)==2:
                    raise model.Problem("Simulated provider failure")
                media.ff("-i",model.BASE/"demo/0.jpg","-frames:v",1,dest)
        w=worker.Worker(self.store,Fake)
        r=self.queue("storyboard",2)
        jid=r.json["id"]
        w.step();w.step()
        failed=self.result(jid)
        self.assertEqual(failed["status"],"failed")
        old=failed["result"]["images"]
        self.assertEqual(len(old),1)
        r=self.queue("storyboard",1,resume=jid)
        self.assertEqual(r.status_code,202,r.json)
        w.step()
        resumed=self.result(r.json["id"])
        self.assertEqual(resumed["status"],"completed")
        self.assertEqual(resumed["result"]["images"][:1],old)
        self.assertEqual(len(calls),3)
        self.assertIn("scene 2 of",calls[2])

    def test_interrupted_submission_and_stale_source(self):
        self.save_draft([dict(start=1,end=3,text="Caption")])
        r=self.queue("storyboard",1)
        jid=r.json["id"]
        with self.store.db(True) as db:
            db.execute("UPDATE jobs SET status='submitting' WHERE id=?",(jid,))
        class Never:
            def __init__(self,token):pass
            def generate_image(self,*_):raise AssertionError("Paid POST must not be retried")
        worker.Worker(self.store,Never).step()
        self.assertEqual(self.result(jid)["status"],"failed")
        p=self.project()
        state=p["state"]
        state["music"]=model.soundtrack(state,{a["id"]:a for a in p["assets"]})
        state["music"][0]["duration"]-=1
        self.assertEqual(self.c.put(self.url,json=dict(state=state,revision=p["revision"])).status_code,200)
        self.assertEqual(self.queue("storyboard",1).status_code,400)
        self.assertEqual(self.queue("storyboard",1,resume=jid).status_code,400)

    def test_validation_and_provider_shapes(self):
        rows=storyboard.turn_captions([{"startMs":0,"endMs":24000,"transcript":" ".join(["word"]*36)}],0,24)
        self.assertEqual(len(rows),3)
        self.assertTrue(all(r["estimated"] for r in rows))
        self.assertEqual(rows[2]["end"],24)
        for invalid in ([dict(start=1,end=2,text="a"),dict(start=1.5,end=3,text="b")],
                        [dict(start=0,end=33,text="too long")]):
            with self.assertRaises(model.Problem):storyboard.captions(invalid,32)
        # API request structures are checked without any external invocation.
        m=worker.Meta("fake")
        with tempfile.TemporaryDirectory(dir=self.store.root) as tmp:
            path=Path(tmp)/"audio.wav"
            path.write_bytes(b"fixture")
            with patch.object(m,"request") as request:
                request.return_value.json.return_value={"turns":[]}
                m.transcribe(path)
                self.assertEqual(request.call_args.args,("POST","/asr/transcribe"))
                settings=json.loads(request.call_args.kwargs["files"]["request"][1])
                self.assertEqual(settings["mode"],"ENDPOINTING")
            with patch.object(m,"request") as request:
                request.return_value.json.return_value={"data":[{"b64_json":"YQ=="}]}
                dest=Path(tmp)/"image.webp"
                m.generate_image("A","768x432","owner",["file-a"],dest)
                self.assertEqual(request.call_args.args,("POST","/images/edits"))
                self.assertEqual(request.call_args.kwargs["json"]["images"],[{"file_id":"file-a"}])
                self.assertEqual(dest.read_bytes(),b"a")
