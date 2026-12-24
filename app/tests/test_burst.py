"""Real FFmpeg checkpoint and worker interruption regressions, without model weights."""
import json
import queue
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import burst
import dreamshaper
import media
import model
import worker


class BurstTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.store = model.Store(tmp.name, False)
        self.owner = model.uid()
        self.source = model.uid()
        self.frame = self.root / "fixture.webp"
        media.ff("-f", "lavfi", "-i", "testsrc2=s=128x72", "-frames:v", "1", self.frame)
        asset = media.ingest(self.frame, "image", self.store.files, self.source, "16:9")
        asset["name"] = "Source"
        with self.store.db(True) as db:
            db.execute("INSERT INTO users VALUES(?,?,NULL,NULL,?)", (self.owner, "test", time.time()))
            self.pid = self.store.new_project(db, self.owner, "Burst")
            model.media_add(db, self.pid, asset)
            self.assets = model.mapping(db,self.pid)
        self.state = model.normalize({"shots":[{"id":self.source,"duration":4,"start":0}]},self.assets)
        self.engine = worker.Worker(self.store)
        self.engine.local_images = Mock()
        self.engine.local_images.upload.side_effect = str
        self.seeds = []
        self.refs = []
        def generate(prompt,size,owner,refs,out,*,seed,cancel):
            self.seeds.append(seed)
            self.refs.append(refs[0])
            self.assertFalse(cancel())
            shutil.copyfile(self.frame, out)
        self.engine.local_images.generate_image.side_effect = generate
        p = patch.object(dreamshaper,"status",return_value={"available":True})
        p.start()
        self.addCleanup(p.stop)

    def task(self, **overrides):
        obj = dict(timeline=self.state["shots"], start=0, duration=2,
                   frequency=2, unit="fps", reference=self.source, prompt="Subtle variation",
                   quality="preview", localStrength=.15, localGuidance=4, seed=42)
        obj.update(overrides)
        return burst.enqueue(self.state,self.assets,obj,self.pid)

    def queue(self, **kw):
        task = self.task(**kw)
        self.jid = model.uid()
        with self.store.db(True) as db:
            db.execute("INSERT INTO jobs(id,project,kind,status,state,price,created,updated,due) VALUES(?,?,'burst','waiting',?,0,?,?,0)",
                       (self.jid,self.pid,model.dumps(self.state),time.time(),time.time()))
        return task

    def row(self):
        with self.store.db() as db:
            return dict(db.execute("SELECT * FROM jobs WHERE id=?",(self.jid,)).fetchone())

    def tick(self):
        self.assertTrue(self.engine.step())
        row = self.row()
        return row,json.loads(row["state"])["burstResult"]

    def stop(self):
        with self.store.db(True) as db:
            db.execute("UPDATE jobs SET cancel_requested=1 WHERE id=?",(self.jid,))

    def verify(self, ident, fps, frames):
        video,sound,duration = media.probe(self.store.files/(ident+".mp4"))
        self.assertFalse(sound)
        path=self.store.files/(ident+".mp4")
        stream=json.loads(media.run(["ffprobe","-v","error","-select_streams","v:0","-show_entries","stream=r_frame_rate,nb_frames","-of","json",str(path)],20))["streams"][0]
        self.assertEqual(stream["r_frame_rate"],f"{fps}/1")
        self.assertEqual(int(stream["nb_frames"]),frames)
        self.assertAlmostEqual(duration,frames/fps,places=3)
        with self.store.db() as db:
            assets=model.mapping(db,self.pid)
        self.assertEqual(set(assets),{self.source,ident})
        self.assertEqual(assets[ident]["burstFps"],fps)
        return assets[ident]

    def test_growing_video_stable_media_and_stop(self):
        self.queue(continuity="previous")
        a,res=self.tick()
        self.assertEqual((res["generated"],res["published"],res["duration"]),(1,1,.5))
        ident=a["output"]
        self.verify(ident,24,12)
        b,res=self.tick()
        self.assertEqual(b["output"],ident)
        self.assertEqual((res["generated"],res["published"],res["duration"]),(2,2,1))
        self.verify(ident,24,24)
        self.stop()
        c,res=self.tick()
        self.assertEqual(c["status"],"completed")
        self.assertTrue(res["stopped"])
        self.assertEqual(c["output"],ident)
        self.assertEqual(self.seeds,[42,43])
        self.assertTrue(self.refs[0].endswith(self.source+".jpg"))
        self.assertTrue(self.refs[1].endswith("frame-00000.webp"))
        self.assertFalse(burst.workdir(self.store,self.jid).exists())

    def test_240_fps_stop_preserves_first_frame(self):
        task=self.queue(frequency=240,duration=.1)
        self.assertEqual((task["count"],task["fps"]),(24,240))
        row,res=self.tick()
        self.assertEqual(res["generated"],1)
        self.assertIsNone(row["output"])
        self.stop()
        row,res=self.tick()
        self.assertEqual(row["status"],"completed")
        self.assertEqual(res["duration"],.1)
        self.assertEqual(self.verify(row["output"],240,24)["burstFrames"],1)
        self.assertEqual(self.seeds,[42])

    def test_frequency_limits_and_exact_cadence(self):
        t=self.task(frequency=50,unit="interval",duration=100)
        self.assertEqual((t["count"],t["fps"],burst.boundary(t,1)),(2,24,1200))
        t=self.task(frequency=240,duration=10)
        self.assertEqual((t["count"],t["fps"],burst.boundary(t,2400)),(2400,240,2400))
        for kw in (dict(frequency=241),dict(frequency=.019),dict(frequency=240,duration=10.1),dict(reference="bad")):
            with self.assertRaises(model.Problem):
                self.task(**kw)

    def test_recover_failed_finalization_without_inference(self):
        self.queue(frequency=240,duration=.1)
        self.tick()
        self.stop()
        with patch.object(burst,"publish",side_effect=media.MediaError("Simulated failure")):
            row,res=self.tick()
        self.assertEqual(row["status"],"failed")
        self.assertEqual((res["generated"],res["published"]),(1,0))
        self.assertTrue(burst.workdir(self.store,self.jid).exists())
        with self.store.db(True) as db:
            db.execute("UPDATE jobs SET status='waiting',due=0 WHERE id=?",(self.jid,))
        row,res=self.tick()
        self.assertEqual(row["status"],"completed")
        self.verify(row["output"],240,24)
        self.assertEqual(self.seeds,[42])

    def test_cancel_before_first_inference(self):
        self.queue()
        self.stop()
        row,res=self.tick()
        self.assertEqual((row["status"],res["generated"],row["output"]),("completed",0,None))
        self.assertEqual(self.seeds,[])

    @unittest.skipUnless(shutil.which("node"), "Optional Node.js unavailable")
    def test_browser_growing_clip_and_stop(self):
        result=subprocess.run(["node",str(Path(__file__).with_name("test_burst_ui.js"))],capture_output=True,text=True,timeout=20)
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)

    def test_exact_last_visible_frame_native_240fps_and_trim(self):
        src=self.root/"sequence.mp4"
        media.ff("-f","lavfi","-i","nullsrc=s=64x64:r=240:d=0.2,geq=lum='16+N*4':cb=128:cr=128",
                 "-c:v","libx264","-crf","0","-bf","0","-pix_fmt","yuv420p",src)
        for cut,index in ((.1,23),(.103,24),(.2,47)):
            dest=self.root/f"tail-{index}.png"
            pts=media.last_visible_frame(src,cut,dest)
            self.assertAlmostEqual(pts,index/240,places=5)
            actual=media.ff("-i",dest,"-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1")
            expected=media.ff("-i",src,"-vf",f"select=eq(n\\,{index})","-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1")
            self.assertEqual(actual,expected)
        # Reordered ordinary 24 fps video also uses its actual presentation timestamps.
        src24=self.root/"ordinary.mp4"
        media.ff("-f","lavfi","-i","nullsrc=s=64x64:r=24:d=0.5,geq=lum='16+N*12':cb=128:cr=128",
                 "-c:v","libx264","-bf","2","-pix_fmt","yuv420p",src24)
        dest=self.root/"tail24.png"
        self.assertAlmostEqual(media.last_visible_frame(src24,.125,dest),2/24,places=5)
        actual=media.ff("-i",dest,"-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1")
        expected=media.ff("-i",src24,"-vf","select=eq(n\\,2)","-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1")
        self.assertEqual(actual,expected)

    def test_burst_recipe_is_carried_into_next_clip(self):
        task=self.queue(continuity="previous",frequency=2,duration=.5,localStrength=.12,localGuidance=3.8)
        row,res=self.tick()
        self.assertEqual(row["status"],"completed")
        recipe=self.verify(row["output"],24,12)["burstRecipe"]
        self.assertEqual(recipe,burst.recipe(task,1))
        self.assertEqual((recipe["frequency"],recipe["localStrength"],recipe["seed"]),(2,.12,43))

    def test_bounded_inference_interrupt(self):
        client=dreamshaper.Client()
        client.responses=Mock()
        client.responses.get.side_effect=queue.Empty
        with patch.object(dreamshaper.time,"monotonic",side_effect=[0,0,11]), patch.object(client,"close") as close:
            with self.assertRaises(dreamshaper.GenerationInterrupted):
                client._receive(180,lambda:True)
            close.assert_called_once()


if __name__ == "__main__":
    unittest.main()
