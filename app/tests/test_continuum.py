"""Actual native frames and whole-cut FFmpeg rendering, no paid providers."""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import continuum
import creative
import media
import model
import test_creative


class ContinuumTests(unittest.TestCase):
    def test_validated_controls(self):
        for name in creative.CONTINUUM_NAMES:
            style=creative.normalize(dict(preset=name,memory=2.25,motion=.5,fidelity=40,reactivity=90))
            self.assertTrue(creative.continuous(style))
            self.assertEqual(style["memory"],2.25)
            self.assertEqual(style["fidelity"],40)
            self.assertEqual(style,creative.normalize(style))
        for key,value in (("memory",3.5),("motion",float("nan")),("fidelity",True),("reactivity",101),("memory","1.5")):
            with self.assertRaises(model.Problem):
                creative.normalize(dict(preset="continuum_loom",**{key:value}))

    @unittest.skipUnless(shutil.which("c++"),"Native compiler unavailable")
    def test_native_memory_motion_and_determinism(self):
        w,h,count=84,64,48
        a=bytes(v for y in range(h) for x in range(w) for v in (120+(x*4)%120,10+(y*3)%40,10))
        b=bytes(v for y in range(h) for x in range(w) for v in (8,20+(x*5)%40,130+(y*3)%120))
        source=a*24+b*24;length=len(a)
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            binary=continuum.compile_core(root)
            features=root/"features.txt"
            features.write_text("".join(f"0.8 0.9 0.5 0.3 0.2 {int(n==24)}\n" for n in range(count)))
            def apply(mode,**opts):
                style=creative.normalize(dict(preset=mode,**opts))
                args=continuum.render_args(binary,(w,h),count,style,features)
                p=subprocess.run(list(map(str,args)),input=source,capture_output=True,check=True,timeout=20)
                self.assertEqual(len(p.stdout),len(source))
                self.assertIn(b"FRAME 48",p.stderr)
                return p.stdout
            outputs=[]
            for mode in creative.CONTINUUM_NAMES:
                with self.subTest(mode=mode):
                    result=apply(mode)
                    outputs.append(result)
                    self.assertEqual(result,apply(mode))
                    self.assertEqual(apply(mode,fidelity=100),source)
                    self.assertNotEqual(result[:length],result[20*length:21*length],"static source must evolve")
                    self.assertEqual(result[23*length:24*length],result[24*length:25*length],"first frame of new shot should retain the previous composition")
                    cut=result[36*length:37*length]
                    self.assertGreater(sum(cut[::3])/ (w*h),15,"earlier red material must survive the cut")
                    self.assertGreater(sum(cut[2::3])/(w*h),30,"new blue material enters the frame")
                    self.assertNotEqual(result,apply(mode,reactivity=0))
            self.assertEqual(len(set(outputs)),len(creative.CONTINUUM_NAMES))

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("c++"),"Native render tools unavailable")
    def test_real_test_range_crosses_cut_with_sound_and_captions(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            for name,color in (("red","red"),("blue","blue")):
                media.ff("-f","lavfi","-i",f"color=c={color}:s=160x160","-frames:v",1,root/(name+".jpg"))
            test_creative.CreativeExportTests.music(root/"music.wav")
            assets={name:dict(file=name+".jpg",kind="image",sound=False) for name in ("red","blue")}
            assets["music"]=dict(file="music.wav",kind="audio",sound=True,duration=4)
            music=[dict(id="music",duration=4,start=0)]
            state=dict(ratio="1:1",music=music,shots=[dict(id="red",start=0,duration=2),dict(id="blue",start=0,duration=2)],
                       storyboard=dict(source=music,captions=[dict(start=1.5,end=2.5,text="CONTINUOUS")]))
            from caption_overlay import current_rows
            self.assertTrue(current_rows(state,assets))
            dest=root/"continuum.mp4";phases=[]
            media.render(state,assets,root,dest,lambda *_:None,window=dict(start=36,frames=24),
                         burn_captions=True,creative_style=dict(preset="continuum_loom",resolution="720p"),phase=phases.append)
            v,a,d=media.probe(dest)
            self.assertEqual((v["width"],v["height"]),(720,720))
            self.assertTrue(a);self.assertAlmostEqual(d,1,places=2)
            self.assertEqual(v["avg_frame_rate"],"24/1")
            self.assertIn("Continuum · compositing 100%",phases)
            rgb=media.ff("-ss","0.83","-i",dest,"-vf","crop=2:2:360:360,scale=1:1","-frames:v",1,"-pix_fmt","rgb24","-f","rawvideo","-")
            self.assertGreater(rgb[0],30,"cross-cut history was reset")
            self.assertGreater(rgb[2],30,"new shot not visible")
            # Audio should match the same range from a Clean export byte-for-byte.
            clean=root/"clean.mp4"
            media.render(state,assets,root,clean,lambda *_:None,window=dict(start=36,frames=24))
            def audio(file):
                return media.ff("-i",file,"-map","0:a:0","-vn","-f","s16le","-")
            self.assertEqual(audio(dest),audio(clean))
