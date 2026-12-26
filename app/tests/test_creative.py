"""Offline real media tests for creative finishing, timing and job snapshots."""
import array
import json
import math
import shutil
from pathlib import Path
import tempfile
import unittest
import wave

import creative
import media
import model


class CreativeExportTests(unittest.TestCase):
    def test_metal_export_settings(self):
        import metal_fx
        from unittest.mock import patch
        style = creative.normalize(dict(preset="custom", post0=50, post13=75))
        self.assertTrue(metal_fx.post_enabled(style))
        self.assertEqual(creative.normalize(style), style)
        self.assertFalse(metal_fx.post_enabled(creative.normalize(dict(preset="clean", post0=50))))
        with self.assertRaises(model.Problem):
            creative.normalize(dict(preset="custom", post0=101))
        with patch.object(metal_fx, "executable", return_value=(None, "renderer")):
            args = metal_fx.export_command(style, 64, 64, 2, "features.txt")
        self.assertEqual(args[-17:-3], ["50"] + ["0"]*12 + ["75"])
        self.assertEqual(args[-3:], ["0", "8", "1"])
        self.assertTrue(all(isinstance(x,str) for x in args))

    def test_presets_validation_and_seed(self):
        self.assertEqual(set(creative.PRESETS), {"clean", "drift", "pulse", "kinetic", "spectral", "redline", "datamosh", "art_bitplane", "art_echo", "art_lag", "art_jet", "art_pseudo", "art_difference", "art_xor", "art_rainbow", "art_color", "continuum_flow", "continuum_loom", "continuum_trace"})
        for name in creative.PRESETS:
            style=creative.normalize({"preset":name})
            self.assertIn(style["grade"],creative.GRADES)
            self.assertEqual(creative.audio_filters(style),[])
            self.assertFalse(style["shake"], "Camera shake must be an explicit custom effect")
        self.assertFalse(creative.visual(creative.normalize({})))
        self.assertTrue(creative.reactive(creative.normalize({"preset":"redline"})))
        for bad in ({"preset":"unknown"},{"preset":"pulse","seed":-1},{"preset":"redline","strength":1000},
                    {"preset":"custom","scan":"filter=/etc/passwd"},{"preset":"custom","pulse":1},
                    {"preset":"custom","transitionSeconds":float("inf")}):
            with self.assertRaises(model.Problem):
                creative.normalize(bad)
        s=creative.normalize({"preset":"redline","seed":921})
        self.assertEqual([creative.transition_for(s,i,48,48) for i in range(10)],
                         [creative.transition_for(s,i,48,48) for i in range(10)])
        self.assertIsNone(creative.transition_for(s,1,2,48))
        c=creative.normalize({"preset":"custom","bassBoost":True,"compress":True,"echo":True})
        self.assertEqual(len(creative.audio_filters(c)),4)
        self.assertTrue(creative.normalize({"preset":"custom","shake":True,"pulse":False})["shake"])

    @staticmethod
    def music(path):
        # Silence, bass, midrange, treble: one second each, at equal volume.
        with wave.open(str(path),"wb") as f:
            f.setparams((2,2,48000,0,"NONE","not compressed"))
            for hz in (0,90,800,4500):
                samples=array.array("h")
                for n in range(48000):
                    v=round(13000*math.sin(2*math.pi*hz*n/48000))
                    samples.extend((v,v))
                import sys
                if sys.byteorder!="little":
                    samples.byteswap()
                f.writeframes(samples.tobytes())

    def test_audio_frequency_response(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"music.wav"
            self.music(p)
            f=creative.analyse(p,96)
            self.assertTrue(all(len(v)==96 for v in f.values()))
            self.assertLess(max(f["level"][:20]),.01)
            self.assertGreater(sum(f["bass"][32:44]),sum(f["bass"][80:92])+3)
            self.assertGreater(sum(f["mid"][56:68]),sum(f["mid"][8:20])+3)
            self.assertGreater(sum(f["top"][80:92]),sum(f["top"][32:44])+3)
            self.assertGreater(max(f["accent"]),.5)

    def test_real_creative_render_and_transition_duration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            for name,color in (("red","red"),("blue","blue")):
                media.ff("-f","lavfi","-i",f"color=c={color}:s=160x160","-frames:v",1,root/(name+".jpg"))
            self.music(root/"music.wav")
            assets={name:dict(file=name+".jpg",kind="image",sound=False) for name in ("red","blue")}
            assets["music"]=dict(file="music.wav",kind="audio",sound=True,duration=4)
            source=[dict(id="music",duration=4,start=0)]
            state=dict(ratio="1:1",music=source,shots=[dict(id="red",start=0,duration=2),dict(id="blue",start=0,duration=2)])
            opts=creative.normalize(dict(preset="custom",drift=False,pulse=False,transition="fade",transitionSeconds=.75))
            result=root/"transition.mp4"
            media.render(state,assets,root,result,lambda *_:None,creative_style=opts)
            def pixel(file,t):
                return tuple(media.ff("-ss",t,"-i",file,"-vf","crop=2:2:360:360,scale=1:1",
                                      "-frames:v",1,"-an","-pix_fmt","rgb24","-f","rawvideo","-")[:3])
            early,mid,late=pixel(result,2),pixel(result,2.375),pixel(result,3.1)
            self.assertGreater(early[0],early[2]+50)
            self.assertTrue(mid[0]>35 and mid[2]>35,mid)
            self.assertGreater(late[2],late[0]+50)
            v,a,d=media.probe(result)
            self.assertEqual(v["avg_frame_rate"],"24/1")
            self.assertTrue(a)
            self.assertAlmostEqual(d,4,places=2)
            # The heaviest preset works on stills and a moving, trimmed clip.
            media.ff("-f","lavfi","-i","testsrc2=s=320x240:r=24:d=3",*media.CODEC,root/"motion.mp4")
            assets["moving"]=dict(file="motion.mp4",kind="video",sound=False,duration=3)
            state["shots"]=[dict(id="red",start=0,duration=2),dict(id="moving",start=.25,duration=2)]
            state["storyboard"]=dict(source=source,captions=[dict(start=1,end=3,text="Timed lyric")])
            extreme=root/"redline.mp4"
            can_ass=b" ass " in media.run(["ffmpeg","-hide_banner","-filters"],20)
            compiler = shutil.which("c++") or shutil.which("g++") or shutil.which("clang++")
            opts=creative.normalize({"preset":"redline" if compiler else "spectral","seed":642})
            media.render(state,assets,root,extreme,lambda *_:None,burn_captions=can_ass,creative_style=opts)
            v,a,d=media.probe(extreme)
            if compiler:
                self.assertEqual((v["width"],v["height"]),(1080,1080))
                tags=json.loads(media.run(["ffprobe","-v","error","-select_streams","v:0",
                    "-show_entries","stream=color_space,color_transfer,color_primaries,color_range",
                    "-of","json",extreme],20))["streams"][0]
                self.assertEqual(tags,dict(color_range="tv",color_space="bt709",
                                           color_transfer="bt709",color_primaries="bt709"))
            self.assertTrue(a)
            self.assertEqual(v["avg_frame_rate"],"24/1")
            self.assertAlmostEqual(d,4,places=2)

    def test_pulse_motion_and_audio_effect(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            media.ff("-f","lavfi","-i","testsrc=s=320x240","-frames:v",1,root/"still.jpg")
            self.music(root/"music.wav")
            assets={"still":dict(file="still.jpg",kind="image",sound=False),
                    "music":dict(file="music.wav",kind="audio",sound=True,duration=4)}
            source=[dict(id="music",start=0,duration=4)]
            state=dict(ratio="16:9",shots=[dict(id="still",start=0,duration=4)],music=source)
            style=creative.normalize({"preset":"custom","strength":100,"drift":False,"pulse":True,
                                       "transition":"none","bassBoost":True,"compress":True,"echo":True})
            out=root/"pulse.mp4"
            media.render(state,assets,root,out,lambda *_:None,creative_style=style)
            def frame(t):
                return media.ff("-ss",t,"-i",out,"-frames:v",1,"-an","-vf","scale=160:90","-pix_fmt","rgb24","-f","rawvideo","-")
            self.assertNotEqual(frame(.25),frame(1.5))
            self.assertGreater(sum(abs(a-b) for a,b in zip(frame(.25),frame(1.5))),10000)
            self.assertAlmostEqual(media.probe(out)[2],4,places=2)

    def test_drift_uses_fractional_pixel_motion(self):
        # Track a high-contrast vertical edge across 72 gentle drift frames.
        # Integer crop-based zoompan produced long identical runs and >1px jumps.
        # The subpixel sampler must move continuously rather than merely enlarging
        # and rounding an integer crop at each frame.
        w,h,count=640,360,72
        style=creative.normalize({"preset":"drift","strength":25,"seed":42})
        with tempfile.TemporaryDirectory() as tmp:
            script=Path(tmp)/"motion.ffgraph"
            graph=creative.graph(style,{},0,count,0,(w,h),"setsar=1,fps=24,format=yuv420p")
            self.assertIn("perspective=",graph)
            self.assertIn("interpolation=cubic",graph)
            self.assertNotIn("zoompan=",graph)
            script.write_text(graph)
            source=f"nullsrc=s={w}x{h}:r=24:d=3,geq=lum=if(lt(X\\,{w//3})\\,16\\,235):cb=128:cr=128"
            result=media.ff("-f","lavfi","-i",source,"-filter_complex_threads",2,
                            "-filter_complex_script",script,"-map","[v]","-frames:v",count,
                            "-pix_fmt","gray","-f","rawvideo","-")
            self.assertEqual(len(result),w*h*count)
            values=[sum(255-v for v in result[i*w*h+h//2*w:i*w*h+h//2*w+w])/255 for i in range(count)]
            self.assertGreater(max(values)-min(values),1.)
            self.assertGreaterEqual(len(set(values)),45)
            self.assertLess(max(abs(b-a) for a,b in zip(values,values[1:])),.25)

    def test_zoom_pulse_keeps_fixed_optical_centre(self):
        # Real fractional-pixel render with both drift and pulse at maximum
        # strength. The source has a centred white rectangle on black; its
        # apparent size should change without tracing a circle/figure-eight.
        w,h,count=640,360,96
        style=creative.normalize({"preset":"custom","strength":150,
                                  "drift":True,"pulse":True,"shake":False,
                                  "transition":"none"})
        # Abrupt on/off beats plus isolated one-frame spikes challenge the
        # smoothing, unlike the constant tones used in the audio tests.
        bass=[float(12 <= n%24 < 20 or n%24 == 4) for n in range(count)]
        levels=[.4+.4*v for v in bass]
        features={"bass":bass,"level":levels}
        with tempfile.TemporaryDirectory() as tmp:
            script=Path(tmp)/"zoom.ffgraph"
            script.write_text(creative.graph(style,features,0,count,0,(w,h),
                                             "setsar=1,fps=24,format=yuv420p"))
            source=f"color=c=black:s={w}x{h}:r=24:d=4,drawbox=x={w//2-80}:y={h//2-48}:w=160:h=96:color=white:t=fill"
            result=media.ff("-f","lavfi","-i",source,"-filter_complex_threads",2,
                            "-filter_complex_script",script,"-map","[v]","-frames:v",count,
                            "-pix_fmt","gray","-f","rawvideo","-")
        self.assertEqual(len(result),w*h*count)
        widths, centres_x, centres_y = [],[],[]
        for n in range(count):
            frame=result[n*w*h:(n+1)*w*h]
            row=frame[(h//2)*w:(h//2+1)*w]
            col=frame[w//2::w]
            widths.append(sum(row)/255)
            centres_x.append(sum(i*v for i,v in enumerate(row))/sum(row))
            centres_y.append(sum(i*v for i,v in enumerate(col))/sum(col))
        self.assertGreater(max(widths)-min(widths),5, "Zoom must still visibly pulse")
        self.assertLess(max(centres_x)-min(centres_x),.35, "Unintended horizontal motion")
        self.assertLess(max(centres_y)-min(centres_y),.35, "Unintended vertical motion")
        velocity=[b-a for a,b in zip(widths,widths[1:])]
        self.assertLess(max(map(abs,velocity)),3., "Abrupt zoom jump")
        self.assertLess(max(abs(b-a) for a,b in zip(velocity,velocity[1:])),1., "Zoom jerk")

    def test_pulse_excludes_other_camera_motion(self):
        s=creative.normalize(dict(preset="custom",pulse=True,drift=True,shake=True,engine="redline"))
        self.assertFalse(s["drift"])
        self.assertFalse(s["shake"])
        self.assertTrue(creative.post_style(s)["pulse"])
        self.assertFalse(creative.normalize(dict(preset="redline"))["drift"])

    def test_zoom_envelope_is_continuous_across_shots(self):
        features={"bass":[0.]*12+[1.]*12+[0.]*12,"level":[.5]*36}
        whole=creative.pulse_envelope(features,0,36)
        self.assertEqual(whole[:18],creative.pulse_envelope(features,0,18))
        self.assertEqual(whole[18:],creative.pulse_envelope(features,18,18))
        self.assertGreater(max(whole)-min(whole),.04)
        self.assertLess(max(abs(b-a) for a,b in zip(whole,whole[1:])),.01)

    def test_export_options_snapshot_and_default_clean(self):
        import studio
        with tempfile.TemporaryDirectory() as tmp:
            app=studio.create_app(tmp,False)
            c=app.test_client()
            c.environ_base["HTTP_X_QBRIQ"]="studio"
            pid=c.get("/api/projects").json["items"][0]["id"]
            url="/api/projects/"+pid
            p=c.get(url).json
            state=p["state"]
            style=creative.normalize({"preset":"custom","seed":592,"scan":"columns","bassBoost":True})
            state["exportStyle"]=style
            self.assertEqual(c.put(url,json=dict(state=state,revision=p["revision"])).status_code,200)
            p=c.get(url).json
            self.assertEqual(p["state"]["exportStyle"],style)
            ident=model.uid()
            r=c.post(url+"/jobs",json=dict(kind="export",id=ident,revision=p["revision"],creative=style))
            self.assertEqual(r.status_code,202,r.json)
            with app.store.db(True) as db:
                snap=json.loads(db.execute("SELECT state FROM jobs WHERE id=?",(ident,)).fetchone()[0])
                self.assertEqual(snap["exportStyle"],style)
                db.execute("UPDATE jobs SET status='failed' WHERE id=?",(ident,))
            ident=model.uid()
            r=c.post(url+"/jobs",json=dict(kind="export",id=ident,revision=p["revision"]))
            self.assertEqual(r.status_code,202,r.json)
            with app.store.db() as db:
                snap=json.loads(db.execute("SELECT state FROM jobs WHERE id=?",(ident,)).fetchone()[0])
                self.assertEqual(snap["exportStyle"]["preset"],"clean")
