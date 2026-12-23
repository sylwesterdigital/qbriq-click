"""Real offline procedural graphics, placement and worker tests."""
import json
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import media
import model
import procedural
import storyboard
import worker


class ProceduralTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Optional Node.js unavailable")
    def test_procedural_placement_ui(self):
        proc=subprocess.run(["node",str(Path(__file__).with_name("test_procedural_ui.js"))],capture_output=True,text=True,timeout=15)
        self.assertEqual(proc.returncode,0,proc.stdout+proc.stderr)

    def test_validated_settings_and_caption_words(self):
        for shape in procedural.SHAPES:
            self.assertEqual(procedural.normalize({"shape":shape})["shape"],shape)
        for bad in ({"shape":"shell"},{"columns":0},{"size":200},{"foreground":"red;script"},
                    {"captions":"true"},{"alphabet":""},{"seed":-1},{"opacity":2}):
            with self.assertRaises(model.Problem):
                procedural.normalize(bad)
        rows=[dict(start=1,end=3,text="żółw MUSIC"),dict(start=4,end=5,text="BEAT")]
        values=list(procedural.caption_frames(rows,1,96,"XYZ"))
        self.assertNotEqual(values[0][0],values[24][0])
        self.assertEqual(values[24][1],"MUSIC")
        self.assertEqual(values[48],(0,"XYZ"))
        self.assertEqual(values[72][1],"BEAT")
        self.assertEqual(values,list(procedural.caption_frames(rows,1,96,"XYZ")))

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("c++"), "Native render tools unavailable")
    def test_all_shapes_draw_actual_pixels(self):
        import subprocess
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            binary=procedural.compile_core(folder)
            features=folder/"features.txt"
            features.write_text("0.9 0.8 0.6 0.4 0.5 23 4142433132\n")
            blank=bytes(96*72*3)
            for shape in procedural.SHAPES:
                run=subprocess.run([str(binary),"96","72","1",shape,"ripple","bands","8","85","100","100",
                                    "ffffff","ff0000","42",str(features)],input=blank,capture_output=True,check=True,timeout=10)
                self.assertEqual(len(run.stdout),len(blank))
                self.assertGreater(sum(run.stdout),0,shape)
            # A fixed pattern, frame and seed must respond to the measured bands, not just time.
            def response(line):
                features.write_text(line)
                return subprocess.run([str(binary),"96","72","1","dot","spectrum","bands","8","85","100","100",
                                       "ffffff","ffffff","42",str(features)],input=blank,capture_output=True,check=True,timeout=10).stdout
            bass=response("0.8 1.0 0.1 0.0 0.0 0 41\n")
            treble=response("0.8 0.0 0.1 1.0 0.0 0 41\n")
            self.assertNotEqual(bass,treble)

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("c++"), "Native render tools unavailable")
    def test_worker_local_video_and_range_overlay(self):
        with tempfile.TemporaryDirectory() as tmp:
            store=model.Store(tmp,False)
            with store.db(True) as db:
                owner=model.uid()
                db.execute("INSERT INTO users VALUES(?,?,NULL,NULL,?)",(owner,"local",time.time()))
                pid=store.new_project(db,owner,"FX demo",True)
                row=db.execute("SELECT * FROM projects WHERE id=?",(pid,)).fetchone()
                assets=model.mapping(db,pid)
                state=model.normalize(json.loads(row["state"]),assets)
                state["storyboard"]=storyboard.normalize_draft(dict(source=media.soundtrack(state,assets),
                    captions=[dict(start=0,end=2,text="ALPHA BETA")],model="meta"),assets)
                # A new generated clip after picture footage may leave a reusable spacer.
                empty=dict(state,shots=[])
                task=procedural.enqueue(empty,assets,dict(start=2,duration=1,timeline=[],
                     settings=dict(shape="ascii",mode="generate")),pid)
                self.assertEqual(task["placement"],[dict(slot="gap",start=0,duration=2),dict(slot="generated",start=0,duration=1)])
                for invalid in [dict(start=31,duration=2,timeline=state["shots"],settings={"mode":"overlay"}),
                                dict(start=0,duration=121,timeline=state["shots"],settings={}),
                                dict(start=0,duration=1,timeline=[],settings={})]:
                    with self.assertRaises(model.Problem):
                        procedural.enqueue(state,assets,invalid,pid)
                base=json.loads(model.dumps(state))
            for mode,shape,start in (("generate","ascii",.25),("overlay","cross",1.0)):
                state=json.loads(model.dumps(base))
                task=procedural.enqueue(state,assets,dict(start=start,duration=1,timeline=state["shots"],
                    settings=dict(mode=mode,shape=shape,columns=20,resolution="720p")),pid)
                self.assertEqual(task["placement"][task["index"]],dict(slot="generated",start=0,duration=1))
                jid=model.uid()
                with store.db(True) as db:
                    db.execute("INSERT INTO jobs(id,project,kind,status,state,price,created,updated,due) VALUES(?,?,?,'waiting',?,?,?,?,?)",
                        (jid,pid,"procedural",model.dumps(state),0,time.time(),time.time(),0))
                with patch("requests.request",side_effect=AssertionError("Paid provider request")):
                    self.assertTrue(worker.Worker(store).step())
                with store.db() as db:
                    job=db.execute("SELECT * FROM jobs WHERE id=?",(jid,)).fetchone()
                    self.assertEqual(job["status"],"completed",job["message"])
                    generated=model.mapping(db,pid)[job["output"]]
                    self.assertEqual(generated["origin"],"procedural")
                    self.assertEqual(generated["proceduralGeneration"]["shape"],shape)
                    self.assertEqual(generated["duration"],1.0)
                    self.assertFalse(generated["sound"],"Score must remain independently editable")
                    self.assertEqual((generated["width"],generated["height"]),(1280,720))
                    raw=media.ff("-i",store.files/generated["file"],"-vf","scale=96:54","-pix_fmt","rgb24","-f","rawvideo","-")
                    frame_size=96*54*3
                    self.assertEqual(len(raw),24*frame_size)
                    self.assertNotEqual(raw[:frame_size],raw[-frame_size:],"Graphics must animate")
                    self.assertGreater(max(raw),70)
                    self.assertTrue((store.files/(generated["id"]+".thumb.jpg")).exists())
                    self.assertEqual(json.loads(db.execute("SELECT state FROM projects WHERE id=?",(pid,)).fetchone()[0])["shots"],base["shots"])

