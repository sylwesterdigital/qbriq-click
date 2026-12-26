"""Framing persistence and FFmpeg pixel checks for both orientation changes."""
import shutil
import tempfile
import unittest
from pathlib import Path

import media
import model


class FramingTests(unittest.TestCase):
    def test_normalize_and_preserve(self):
        assets = {"art": dict(id="art", kind="image", duration=0, sound=False)}
        clip = dict(id="art", start=0, duration=1)
        raw = dict(shots=[clip, dict(clip, fit="cover"), dict(clip, fit="contain")])
        normalized = model.normalize(raw, assets)
        self.assertEqual(normalized["shots"], [clip, dict(clip, fit="cover"), clip])
        self.assertEqual(model.normalize(normalized, assets), normalized)
        for value in ("stretch", None, True, [], {"mode": "cover"}):
            with self.subTest(value=value), self.assertRaises(model.Problem):
                model.normalize(dict(shots=[dict(clip, fit=value)]), assets)

    def test_single_frame_normalization(self):
        assets = {"art": dict(id="art", kind="image", duration=0, sound=False)}
        state = model.normalize(dict(shots=[dict(id="art", start=0, duration=.042)]), assets)
        self.assertEqual(state["shots"][0]["duration"], .042)

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg unavailable")
    def test_centered_crop_and_contain(self):
        # The center is red, the excess sides are blue. Fill must keep red at
        # every edge; Entire image must retain blue sides and black padding.
        for sw, sh, tw, th in ((160,90,90,160),(90,160,160,90)):
            with self.subTest(size=(sw,sh,tw,th)):
                upright = sw < sh
                x, y, bw, bh = (0,40,sw,80) if upright else (40,0,80,sh)
                source = f"color=blue:s={sw}x{sh},drawbox=x={x}:y={y}:w={bw}:h={bh}:color=red:t=fill"
                def pixels(mode):
                    return media.ff("-f","lavfi","-i",source,"-vf",media.fit("1:1",(tw,th),"rgb24",mode),
                                    "-frames:v",1,"-pix_fmt","rgb24","-f","rawvideo","-")
                filled, contained = pixels("cover"),pixels("contain")
                self.assertEqual(len(filled),tw*th*3)
                def at(data,x,y):
                    i=(y*tw+x)*3
                    return tuple(data[i:i+3])
                for px,py in ((2,2),(tw-3,th-3),(tw//2,th//2)):
                    self.assertGreater(at(filled,px,py)[0],200)
                    self.assertLess(at(filled,px,py)[2],25)
                self.assertLess(max(at(contained,2,2)),25)
                edge = (tw//2,2) if upright else (2,th//2)
                self.assertGreater(at(contained,*edge)[2],200)

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg unavailable")
    def test_export_two_independent_fits_and_test_range(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root/"art.jpg"
            media.ff("-f","lavfi","-i","color=red:s=160x90","-frames:v",1,path)
            assets = {"art": dict(id="art", file=path.name, kind="image", sound=False, duration=0)}
            state = model.normalize(dict(ratio="9:16", shots=[
                dict(id="art",start=0,duration=.25,fit="cover"),
                dict(id="art",start=0,duration=.25),
            ]), assets)
            dest=root/"two.mp4"
            media.render(state,assets,root,dest,lambda *_:None)
            v,_,duration=media.probe(dest)
            self.assertEqual((v["width"],v["height"]),(720,1280))
            self.assertAlmostEqual(duration,.5,places=2)
            def edge(path, time):
                return media.ff("-ss",str(time),"-i",path,"-vf","crop=2:2:8:8,scale=1:1","-frames:v",1,
                                "-pix_fmt","rgb24","-f","rawvideo","-")
            self.assertGreater(edge(dest,.08)[0],200)
            self.assertLess(max(edge(dest,.33)),25)
            selected=root/"range.mp4"
            media.render(state,assets,root,selected,lambda *_:None,window=dict(start=0,frames=3))
            self.assertGreater(edge(selected,0)[0],200)
