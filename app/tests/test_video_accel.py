"""VideoToolbox routing, fallback and real FFmpeg regressions (no provider calls)."""
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

import media
import video_accel as vt


class VideoAccelerationTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(vt._probe.cache_clear)
        self.addCleanup(patch.stopall)
        self.env = patch.dict(os.environ, {"QBRIQ_VIDEO_ACCEL": "auto"})
        self.env.start()

    def mac(self, encode="quality", decode=True):
        patch.object(vt.sys, "platform", "darwin").start()
        patch.object(vt, "capabilities", return_value=vt.Capabilities(encode, decode)).start()

    def test_ubuntu_and_explicit_software_do_not_probe(self):
        args = ["ffmpeg", "-i", "input.mp4", *media.CODEC, "out.mp4"]
        with patch.object(vt.sys, "platform", "linux"), patch.object(vt, "_probe") as probe:
            self.assertEqual(vt.command(args).args, args)
            self.assertEqual(vt.status()["label"], "Software (FFmpeg)")
            probe.assert_not_called()
        with patch.object(vt.sys, "platform", "darwin"), patch.dict(os.environ, {"QBRIQ_VIDEO_ACCEL":"software"}), patch.object(vt, "_probe") as probe:
            self.assertEqual(vt.command(args).args, args)
            self.assertFalse(vt.status()["encode"])
            probe.assert_not_called()

    def test_actual_probe_tries_quality_then_bitrate_and_independent_decode(self):
        vt._probe.cache_clear()
        frame = b"\0" * (128 * 128 * 3 // 2 * 3)
        with patch.object(vt, "_try", side_effect=[b"", b"avc", frame]) as probe:
            caps = vt._probe()
            self.assertEqual(caps.encode, "bitrate")
            self.assertTrue(caps.decode)
            self.assertIn("-allow_sw", probe.call_args_list[1].args[0])
            self.assertIn("videotoolbox", probe.call_args_list[2].args[0])
            self.assertEqual(vt._probe(), caps)
            self.assertEqual(probe.call_count, 3)
        vt._probe.cache_clear()
        with patch.object(vt, "_try", side_effect=[b"", b"", b"software avc", frame]):
            caps = vt._probe()
            self.assertFalse(caps.encode)
            self.assertTrue(caps.decode)

    def test_command_maps_quality_keeps_filters_restrictions_and_audio(self):
        self.mac()
        args = ["ffmpeg", *media.source(Path("input.mov")), "-vf", "scale=1280:720,ass=filename=captions.ass",
                *media.CODEC, "-crf", "16", *media.AAC, "-frames:v", "72", "output.mp4"]
        plan = vt.command(args)
        self.assertTrue(plan.encode and plan.decode)
        self.assertEqual(plan.args[plan.args.index("-i")-2:plan.args.index("-i")], ["-hwaccel","videotoolbox"])
        self.assertIn(media.FORMATS, plan.args)
        self.assertIn("file,pipe", plan.args)
        self.assertIn("h264_videotoolbox", plan.args)
        self.assertIn("82", plan.args)
        self.assertNotIn("-crf", plan.args)
        self.assertNotIn("-preset", plan.args)
        self.assertIn("yuv420p", plan.args)
        self.assertIn("aac", plan.args)
        self.assertIn("scale=1280:720,ass=filename=captions.ass", plan.args)
        self.assertEqual(plan.args[-1], "output.mp4")
        self.assertIn("libx264", args)
        # Native raw RGB renderer: hardware encode, never hwdecode its input pipe.
        piped = vt.command(["ffmpeg", "-f", "rawvideo", "-i", "pipe:0", *media.CODEC, "out.mp4"])
        self.assertTrue(piped.encode)
        self.assertFalse(piped.decode)

    def test_bitrate_compatibility_and_codec_specific_exceptions(self):
        self.mac("bitrate")
        args = ["ffmpeg", "-i", "still.jpg", *media.CODEC, "out.mp4"]
        plan = vt.command(args)
        self.assertIn("10M", plan.args)
        self.assertNotIn("-q:v", plan.args)
        self.assertFalse(plan.decode)
        for args in (
            ["ffmpeg","-i","song.mp3","-vn","-c:a","aac","out.m4a"],
            ["ffmpeg","-i","clip.mp4","-c:v","copy","out.mp4"],
            ["ffmpeg","-i","frame.webp",*media.CODEC,"-bf","0","-f","h264","part.h264"],
            ["ffmpeg","-f","m4v","-i","mosh-edited.m4v","-c:v","mpeg4","out.m4v"],
            ["ffmpeg","-i","still.jpg","-frames:v","1","out.jpg"],
            ["ffmpeg","-f","lavfi","-i","testsrc2=s=64x64","-c:v","libx264","-crf","0","lossless.mp4"],
        ):
            self.assertEqual(vt.command(args).args,args)
        mosh = vt.command(["ffmpeg","-f","m4v","-i","mosh-edited.m4v",*media.CODEC,"out.mp4"])
        self.assertTrue(mosh.encode)
        self.assertFalse(mosh.decode)
        self.assertTrue(vt.command(["ffmpeg","-f","concat","-safe","1","-i","parts.txt","-f","rawvideo","pipe:1"]).decode)

    def test_decoder_fallback_keeps_encoder_and_software_when_needed(self):
        self.mac()
        args = ["-i","source.mp4",*media.CODEC,"out.mp4"]
        with patch("media.run", side_effect=[media.MediaError("decode failed"), b"success"]) as execute:
            self.assertEqual(media.ff(*args),b"success")
            a,b = (x.args[0] for x in execute.call_args_list)
            self.assertIn("-hwaccel",a)
            self.assertNotIn("-hwaccel",b)
            self.assertIn("h264_videotoolbox",b)
        with patch("media.run", side_effect=[media.MediaError("encode unavailable"),media.MediaError("encode unavailable"),b"ok"]) as execute:
            self.assertEqual(media.ff(*args),b"ok")
            last = execute.call_args_list[-1].args[0]
            self.assertIn("libx264",last)
            self.assertNotIn("h264_videotoolbox",last)
        with patch("media.run", side_effect=media.MediaError("Physical disk or filesystem quota exhausted while processing media.")) as execute:
            with self.assertRaisesRegex(media.MediaError,"quota exhausted"):
                media.ff(*args)
            execute.assert_called_once()

    def test_segment_failure_restarts_entire_group_without_mixed_encoder(self):
        self.mac()
        labels = []
        def execute(args, *_a, **_kw):
            labels.append(("hw" if "h264_videotoolbox" in args else "sw",str(args[-1])))
            if labels[-1] == ("hw","second.mp4"):
                raise media.MediaError("compression session unavailable")
            return b""
        @media.consistent_video
        def group():
            media.ff("-i","first.jpg",*media.CODEC,"first.mp4")
            media.ff("-i","second.jpg",*media.CODEC,"second.mp4")
        with patch("media.run", side_effect=execute):
            group()
        self.assertEqual(labels,[("hw","first.mp4"),("hw","second.mp4"),("sw","first.mp4"),("sw","second.mp4")])
        self.assertIsNone(media._video_group.get())

    def test_stream_parameter_and_frame_count_validation(self):
        def info(extra, frames=3):
            return json.dumps({"streams":[{"codec_name":"h264","width":128,"height":128,
                "pix_fmt":"yuv420p","extradata":extra,"nb_frames":str(frames)}]}).encode()
        token = media._video_group.set({"hardware":True, "software":False, "software_decode":False})
        try:
            with patch("media.run", side_effect=[info("AVC1"),info("AVC1")]):
                media.validate_video_parts(Path("."),[("a.mp4",3),("b.mp4",3)])
            for data in ([info("AVC1"), info("AVC2")], [info("AVC1"),info("AVC1",2)]):
                with patch("media.run", side_effect=data):
                    with self.assertRaises(media.RetryVideoSoftware):
                        media.validate_video_parts(Path("."),[("a.mp4",3),("b.mp4",3)])
        finally:
            media._video_group.reset(token)

    def test_bounded_pipe_fallback_replays_from_beginning(self):
        self.mac()
        decode = ["ffmpeg","-i","source.mp4","-f","rawvideo","pipe:1"]
        encode = ["ffmpeg","-f","rawvideo","-i","pipe:0",*media.CODEC,"out.mp4"]
        effect = ["native","effect"]
        with patch.object(media, "run") as run:
            def executor(d,e,c,*a):
                self.assertEqual(e,effect)
                if "-hwaccel" in d or "h264_videotoolbox" in c:
                    raise media.MediaError("pipeline failed. Check source media and disk space.")
                return "complete"
            from unittest.mock import Mock
            pipeline = Mock(side_effect=executor)
            self.assertEqual(media.accelerated_pipeline(pipeline,decode,effect,encode,Path(".")),"complete")
            self.assertEqual(pipeline.call_count,3)
            self.assertEqual(pipeline.call_args.args[:3],(decode,effect,encode))
            run.assert_not_called()

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"),"FFmpeg unavailable")
    def test_real_video_path_and_exact_frames(self):
        # On an available Mac the actual codec sessions are exercised. Under
        # Ubuntu this verifies unchanged software operation, without a provider.
        with tempfile.TemporaryDirectory() as t:
            folder = Path(t)
            src = folder / "source.mp4"
            media.ff("-f","lavfi","-i","testsrc2=size=160x96:rate=24","-frames:v",24,*media.CODEC,src)
            v, sound, duration = media.probe(src)
            self.assertEqual((v["width"],v["height"],sound),(160,96,False))
            self.assertAlmostEqual(duration,1,places=2)
            dest=folder/"reverse.mp4"
            media.reverse_video(src,0,.5,False,dest)
            video, _, duration = media.probe(dest)
            self.assertEqual(video["avg_frame_rate"], "24/1")
            self.assertAlmostEqual(duration,.5,places=2)
            self.assertTrue(media.ff("-i", dest, "-frames:v",1,"-pix_fmt","rgb24","-f","rawvideo","pipe:1"))


if __name__ == "__main__":
    unittest.main()
