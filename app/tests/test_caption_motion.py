"""Offline JS/Python parity and real local FFmpeg kinetic caption export."""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import caption_overlay as cc
import media
import model


class CaptionMotionTests(unittest.TestCase):
    def test_defaults_validation_and_word_modes(self):
        self.assertEqual(cc.normalize_style({}),cc.DEFAULTS)
        for bad in (dict(mode="x"),dict(entrance="shell"),dict(accentColor="{x}"),dict(x=99),
                    dict(pulse=-1),dict(rotation=91),dict(scaleJitter=float("nan")),dict(seed=True),
                    dict(entranceMs=0)):
            with self.assertRaises(model.Problem):
                cc.normalize_style(bad)
        row=dict(start=.5,end=3.5,text="Żółw\nGolden sky")
        def frame(mode,n):
            return cc.caption_frame(row,n,cc.normalize_style(dict(mode=mode)))
        self.assertEqual(frame("word",12)["segments"],[("Żółw",False)])
        self.assertEqual(frame("word",48)["segments"],[("Golden",False)])
        self.assertEqual(frame("karaoke",48)["segments"],[("Żółw",False),("\n",False),("Golden",True),(" ",False),("sky",False)])
        self.assertEqual(frame("build",48)["segments"],[("Żółw",False),("\n",False),("Golden",True)])
        self.assertEqual(frame("line",48)["segments"],[(row["text"],False)])
        style=cc.normalize_style(dict(mode="word",pulse=100,wander=24,rotation=65,scaleJitter=60,seed=163))
        quiet=cc.caption_frame(row,48,style,0)
        loud=cc.caption_frame(row,48,style,1)
        self.assertNotEqual((quiet["scale"],quiet["x"],quiet["rotation"]),(loud["scale"],loud["x"],loud["rotation"]))
        self.assertEqual(loud,cc.caption_frame(row,48,style,1))
        clips=[dict(id="a",start=.5,duration=1,speed=2),dict(id="b",start=0,duration=2)]
        assets={"a":dict(duration=3,peaks=[0,0,0,100,100,100],sound=True),
                "b":dict(duration=2,peaks=[0,0,0,0],sound=True)}
        v=cc.volume_sampler(clips,assets)
        self.assertGreater(v(.9),v(.05))
        self.assertLess(v(1.5),.01)

    def test_fixed_left_reserves_full_caption(self):
        row=dict(start=0,end=3,text="One two\nthree")
        style=cc.normalize_style(dict(mode="build_left",x=8))
        for frame in (0,24,48):
            data=cc.caption_frame(row,frame,style)
            self.assertEqual("".join(s for s,_ in data["segments"])+data["suffix"],row["text"])
            box,text=cc.frame_payload(data,style,720,720)
            self.assertIn(r"\an1\pos(57.6,676.8)",text)
            self.assertIn(r"One two\Nthree",box)
            if frame<48:self.assertIn(r"\alpha&HFF&",text)

    @unittest.skipUnless(shutil.which("node"),"Optional Node unavailable")
    def test_browser_matches_export_at_absolute_frames(self):
        script=Path(__file__).with_name("test_caption_motion.js")
        row=dict(start=.5,end=3.5,text="Żółw\nGolden sky")
        clips=[dict(id="a",start=.25,duration=3.5,speed=.75)]
        assets={"a":dict(duration=4,peaks=[0,0,15,80,90,5,0,100,20,50,0],sound=True)}
        cases=[]
        v=cc.volume_sampler(clips,assets)
        for mode in cc.MODES:
            for entrance in cc.ENTRANCES:
                style=cc.normalize_style(dict(mode=mode,entrance=entrance,entranceMs=420,
                    x=48,y=67,pulse=85,wander=32,rotation=75,scaleJitter=90,seed=4294967295))
                for frame in (12,15,24,37,40,61,83):
                    cases.append(dict(style=style,frame=frame))
        payload=dict(row=row,clips=clips,assets=assets,cases=cases)
        out=subprocess.run(["node",str(script)],input=json.dumps(payload),capture_output=True,text=True,check=True,timeout=20)
        data=json.loads(out.stdout)
        self.assertEqual(len(data),len(cases))
        for case,js in zip(cases,data):
            f=case["frame"];volume=v(f/24)
            py=cc.caption_frame(row,f,case["style"],volume)
            self.assertAlmostEqual(js["volume"],volume,places=10)
            self.assertEqual(js["frame"]["segments"],[list(x) for x in py["segments"]])
            self.assertEqual(js["frame"]["suffix"],py["suffix"])
            for key in ("word","x","y","scale","rotation","opacity"):
                self.assertAlmostEqual(js["frame"][key],py[key],places=9,msg=key)

    @unittest.skipUnless(shutil.which("node"),"Optional Node unavailable")
    def test_browser_controls_and_live_preview(self):
        out=subprocess.run(["node",str(Path(__file__).with_name("test_caption_motion_ui.js"))],
                           capture_output=True,text=True,timeout=15)
        self.assertEqual(out.returncode,0,out.stdout+out.stderr)

    def test_ass_color_escape_and_range_does_not_restart_motion(self):
        row=dict(start=.5,end=3.5,text=r"RED {\pos(0,0)} BLUE")
        style=cc.normalize_style(dict(mode="karaoke",entrance="pop",x=41,y=65,pulse=90,wander=12,rotation=20))
        with tempfile.TemporaryDirectory() as tmp:
            a,b=(Path(tmp)/n for n in ("full.ass","range.ass"))
            v=lambda t:.8
            self.assertTrue(cc.write_ass(a,[row],style,720,720,0,84,v))
            self.assertTrue(cc.write_ass(b,[row],style,720,720,36,48,v))
            full,part=a.read_text(),b.read_text()
            self.assertNotIn(r"{\pos(0,0)}",full)
            self.assertIn(r"\1c&H66FFBA&",full)
            self.assertIn(r"\fscx",full)
            self.assertIn(r"\frz",full)
            def payload(s,time):
                return next(line.split(",,0,0,0,,",1)[1] for line in s.splitlines() if line.startswith("Dialogue: 1,"+time+","))
            self.assertEqual(payload(full,cc.ass_time(36)),payload(part,"0:00:00.00"))

    @unittest.skipUnless(shutil.which("ffmpeg"),"FFmpeg unavailable")
    def test_export_karaoke_and_audio_motion_actual_pixels(self):
        if b" ass " not in media.run(["ffmpeg","-hide_banner","-filters"],20):
            self.skipTest("FFmpeg has no libass")
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            media.ff("-f","lavfi","-i","color=c=black:s=160x160","-frames:v",1,root/"black.jpg")
            media.ff("-f","lavfi","-i","sine=frequency=440:duration=3","-af","volume='if(lt(t,1.5),0,1)':eval=frame","-c:a","pcm_s16le",root/"music.wav")
            peaks=media.waveform(root/"music.wav")
            assets={"image":dict(file="black.jpg",kind="image",sound=False),
                    "music":dict(file="music.wav",kind="audio",sound=True,duration=3,peaks=peaks)}
            source=[dict(id="music",start=0,duration=3)]
            row=dict(start=.25,end=2.75,text="AAAA BBBB")
            state=dict(ratio="1:1",shots=[dict(id="image",start=0,duration=1.5)]*2,music=source,
                       storyboard=dict(source=source,captions=[row]))
            def render(name,**style):
                state["captionStyle"]=cc.normalize_style(dict(size=8,outline=0,backgroundOpacity=0,
                    color="#ff0000",accentColor="#00ff00",**style))
                dest=root/(name+".mp4")
                media.render(state,assets,root,dest,lambda *_:None,burn_captions=True,window=dict(start=12,frames=48))
                v,sound,d=media.probe(dest)
                self.assertTrue(sound);self.assertAlmostEqual(d,2,places=2)
                return dest
            karaoke=render("karaoke",mode="karaoke")
            def green_box(file,t):
                raw=media.ff("-ss",f"{t:.6f}","-i",file,"-frames:v",1,"-an","-f","rawvideo","-pix_fmt","rgb24","-")
                pts=[(i%720,i//720) for i,(r,g,b) in enumerate(zip(raw[::3],raw[1::3],raw[2::3]))
                     if g>140 and r<100 and b<100]
                self.assertGreater(len(pts),100,"highlight must be actually rendered")
                return (sum(x for x,y in pts)/len(pts),sum(y for x,y in pts)/len(pts),len(pts))
            first=green_box(karaoke,.25);second=green_box(karaoke,1.5)
            self.assertLess(first[0],second[0]-60)
            moved=render("motion",mode="karaoke",x=50,y=48,pulse=75)
            quiet=green_box(moved,.25);loud=green_box(moved,1.5)
            self.assertLess(quiet[1],first[1]-200)
            self.assertGreater(loud[2],quiet[2]*1.4,"actual exported text must grow with louder soundtrack")
            # The same dynamic ASS works when burned after the continuous export engine.
            state["captionStyle"]=cc.normalize_style(dict(mode="karaoke",color="#ff0000",accentColor="#00ff00",
                size=8,y=48,backgroundOpacity=0,pulse=75))
            dest=root/"continuum.mp4"
            media.render(state,assets,root,dest,lambda *_:None,burn_captions=True,
                         window=dict(start=24,frames=24),creative_style=dict(preset="continuum_flow",resolution="720p"))
            self.assertGreater(green_box(dest,.75)[2],100)
            dest=root/"datamosh.mp4"
            media.render(state,assets,root,dest,lambda *_:None,burn_captions=True,
                         window=dict(start=12,frames=48),creative_style=dict(preset="datamosh",resolution="720p"))
            self.assertGreater(green_box(dest,1.5)[2],100)
