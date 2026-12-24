"""Offline local model availability, cache and zero-credit generation contracts."""
import os
import io
import json
import contextlib
from types import SimpleNamespace
from unittest.mock import Mock
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import dreamshaper as ds
import storyboard


class DreamShaperTests(unittest.TestCase):
    def test_platform_and_public_gate(self):
        with patch.object(ds.sys, "platform", "linux"), patch.object(ds, "root_path") as root:
            self.assertEqual(ds.status(), {"supported": False, "available": False})
            ds.install()
            root.assert_not_called()
        with patch.object(ds.sys, "platform", "darwin"), patch.object(ds.platform,"machine",return_value="x86_64"):
            self.assertFalse(ds.supported())
        with patch.object(ds.sys, "platform", "darwin"), patch.object(ds.platform,"machine",return_value="arm64"):
            self.assertTrue(ds.supported())
            self.assertFalse(ds.supported(True))

    def test_ready_requires_model_and_runtime_and_skips_install(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            python = root / "venv/bin/python"
            python.parent.mkdir(parents=True)
            python.touch(mode=0o700)
            with patch.object(ds,"supported",return_value=True), patch.object(ds,"root_path",return_value=root), patch.object(ds,"model_complete",return_value=True):
                self.assertFalse(ds.status()["available"])
                ds.write_json(root / "ready.json", {"runtime":ds.signature(),"revision":ds.REVISION})
                self.assertFalse(ds.status()["available"])
                ds.write_json(root / "model.json", {"revision":ds.REVISION})
                self.assertTrue(ds.status()["available"])
                with patch.object(ds.subprocess,"run") as run:
                    ds.install()
                    run.assert_not_called()
                ds.write_json(root / "ready.json", {"runtime":"old","revision":ds.REVISION})
                self.assertFalse(ds.status()["available"])

    def test_known_checkpoint_no_remote_code(self):
        self.assertEqual(ds.REPO,"SimianLuo/LCM_Dreamshaper_v7")
        self.assertTrue(all(f.endswith((".json",".txt",".safetensors")) for f in ds.FILES))
        self.assertFalse(any(f.startswith(("safety_checker/", "feature_extractor/")) for f in ds.FILES))
        self.assertEqual(ds.offline_env()["HF_HUB_OFFLINE"],"1")
        self.assertEqual(storyboard.batch_price({"model":ds.MODEL,"quality":"hd"},[{},{}]),0)
        for quality, sizes in ds.SIZES.items():
            for ratio, (w,h) in sizes.items():
                a,b=map(int,ratio.split(":"))
                self.assertEqual(w*b,h*a)
                self.assertEqual(storyboard.size_for({"model":ds.MODEL,"quality":quality},ratio),f"{w}x{h}")
                self.assertEqual((w%8,h%8),(0,0))

    def test_local_pipeline_loads_without_optional_checker(self):
        pipe = Mock()
        pipeline = Mock()
        pipeline.from_pretrained.return_value = pipe
        torch = SimpleNamespace(float32="float32")
        with patch.dict(ds.sys.modules, {"torch":torch,
                                        "diffusers":SimpleNamespace(LatentConsistencyModelPipeline=pipeline)}), \
                patch.object(ds, "probe") as probe:
            self.assertIs(ds.load_pipeline(), pipe)
        probe.assert_called_once()
        kwargs = pipeline.from_pretrained.call_args.kwargs
        self.assertIsNone(kwargs["safety_checker"])
        self.assertIsNone(kwargs["feature_extractor"])
        self.assertFalse(kwargs["requires_safety_checker"])
        self.assertEqual(kwargs["torch_dtype"],"float32")
        self.assertTrue(kwargs["local_files_only"])
        self.assertTrue(kwargs["use_safetensors"])
        pipe.to.assert_called_once_with("mps")

    def fake_image(self, high=180):
        image=Mock()
        image.size=(432,768)
        image.convert.return_value=image
        image.getextrema.return_value=((0,high),(0,high),(0,high))
        return image

    def test_local_image_return_without_checker_metadata(self):
        image = self.fake_image()
        pipeline = Mock(return_value=SimpleNamespace(images=[image], nsfw_content_detected=None))
        pipeline.device = SimpleNamespace(type="mps")
        generator = Mock()
        torch = SimpleNamespace(Generator=Mock(return_value=generator),
                                inference_mode=contextlib.nullcontext)
        job = dict(prompt="Gloomy cave with a clothed floating figure",width=432,height=768,
                   steps=4,seed=123,output="/tmp/generated.webp")
        output = io.StringIO()
        with patch.dict(ds.sys.modules, {"torch":torch,
                          "diffusers":SimpleNamespace(LatentConsistencyModelPipeline=Mock())}), \
                patch.dict(os.environ), patch.object(ds, "load_pipeline", return_value=pipeline), \
                patch.object(ds.sys,"stdin",io.StringIO(json.dumps(job)+"\n")), \
                contextlib.redirect_stdout(output), contextlib.redirect_stderr(io.StringIO()):
            ds.serve()
        self.assertEqual([json.loads(line) for line in output.getvalue().splitlines()],
                         [{"ready":True},{"ok":True}])
        image.save.assert_called_once_with(job["output"],format="WEBP",quality=95)

    def test_blank_image_retries_cpu_and_never_saves_black(self):
        black, good = self.fake_image(0), self.fake_image(8)
        pipeline=Mock(side_effect=[SimpleNamespace(images=[black]),SimpleNamespace(images=[good])])
        pipeline.device=SimpleNamespace(type="mps")
        def move(device): pipeline.device.type=device
        pipeline.to.side_effect=move
        generator=Mock()
        torch=SimpleNamespace(Generator=Mock(return_value=generator),
                              inference_mode=contextlib.nullcontext,mps=Mock())
        job=dict(prompt="Gloomy cave",width=432,height=768,steps=4,seed=123,output="unused.webp")
        with patch.dict(ds.sys.modules,{"torch":torch}):
            self.assertIs(ds.Inference(pipeline).render(job),good)
            pipeline.to.assert_called_once_with("cpu")
            self.assertEqual(pipeline.call_count,2)
            self.assertEqual(generator.manual_seed.call_count,2)
            pipeline.side_effect=None
            pipeline.return_value=SimpleNamespace(images=[black])
            with self.assertRaises(ds.BlankImage):
                ds.Inference(pipeline).render(job)
        black.save.assert_not_called()

    def test_image_to_image_uses_shared_weights_and_source_pixels(self):
        image=self.fake_image()
        original=Mock()
        source=Mock()
        opener=Mock(return_value=contextlib.nullcontext(original))
        ops=Mock()
        ops.fit.return_value=source
        PIL=SimpleNamespace(Image=SimpleNamespace(open=opener,Resampling=SimpleNamespace(LANCZOS=1)),ImageOps=ops)
        txt=Mock()
        txt.device=SimpleNamespace(type="mps")
        img=Mock(return_value=SimpleNamespace(images=[image]))
        img_class=Mock()
        img_class.from_pipe.return_value=img
        scheduler=Mock()
        torch=SimpleNamespace(Generator=Mock(return_value=Mock()),inference_mode=contextlib.nullcontext)
        img.scheduler.config.original_inference_steps=50
        with patch.dict(ds.sys.modules, {"torch":torch,"PIL":PIL,
              "diffusers":SimpleNamespace(LatentConsistencyModelImg2ImgPipeline=img_class,LCMScheduler=scheduler)}):
            inference=ds.Inference(txt)
            job=dict(prompt="Add more particles",width=432,height=768,steps=4,seed=17,reference="/project/image.webp")
            self.assertIs(inference.render(job),image)
            self.assertIs(inference.render(job),image)
            # Old requests retain their historical fixed settings.
            self.assertEqual(img.call_args.kwargs["strength"],ds.REFERENCE_STRENGTH)
            self.assertEqual(img.call_args.kwargs["guidance_scale"],ds.PROMPT_GUIDANCE)
            # High fidelity uses the requested source and actual scheduler strength.
            job.update(localStrength=.1,localGuidance=3.5,steps=8)
            self.assertIs(inference.render(job),image)
        img_class.from_pipe.assert_called_once()
        self.assertIs(img_class.from_pipe.call_args.args[0],txt)
        self.assertIs(img.call_args.kwargs["image"],source)
        self.assertEqual(img.call_args.kwargs["strength"],.1)
        self.assertEqual(img.call_args.kwargs["guidance_scale"],3.5)
        self.assertEqual(img.call_args.kwargs["num_inference_steps"],5)
        self.assertNotIn("width",img.call_args.kwargs)
        txt.assert_not_called()

    def test_saved_draft_supports_references_and_continuity(self):
        draft=storyboard.normalize_draft(dict(source=[], model=ds.MODEL,refs=True,continuity=True),{})
        self.assertTrue(draft["refs"])
        self.assertTrue(draft["continuity"])
        self.assertEqual(draft["model"],ds.MODEL)
        self.assertEqual(draft["localStrength"],.35)
        self.assertEqual(draft["localGuidance"],5)
        updated=storyboard.normalize_draft(dict(draft,localStrength=.15,localGuidance=4.2),{})
        self.assertEqual((updated["localStrength"],updated["localGuidance"]),(.15,4.2))
        cloud=storyboard.normalize_draft(dict(updated,model="meta"),{})
        self.assertNotIn("localStrength",cloud)
        self.assertNotIn("localGuidance",cloud)

    def test_local_settings_validate_and_keep_legacy_jobs_stable(self):
        self.assertEqual(ds.settings({},legacy=True),{"localStrength":.75,"localGuidance":8.0})
        for key, values in (("localStrength",[0,.09,.91,True,None,".35",float("nan"),float("inf")]),
                            ("localGuidance",[2.9,13.1,False,None,"5",float("nan")])):
            for value in values:
                with self.subTest(key=key,value=value):
                    with self.assertRaises(ValueError):
                        ds.settings({key:value})
                    from model import Problem
                    with self.assertRaises(Problem):
                        storyboard.normalize_draft(dict(source=[],model=ds.MODEL,**{key:value}),{})
        for strength in (.1,.35,.9):
            self.assertEqual(ds.settings({"localStrength":strength})["localStrength"],strength)

    def test_warm_client_sends_parameters_for_each_request(self):
        with tempfile.TemporaryDirectory() as folder:
            output=Path(folder)/"result.webp"
            output.touch()
            client=ds.Client()
            client.proc=SimpleNamespace(stdin=io.StringIO())
            with patch.object(ds,"status",return_value={"available":True}),patch.object(client,"_start"),patch.object(client,"_receive",return_value={"ok":True}):
                for strength,guidance in ((.2,3.5),(.6,9.0)):
                    client.local_settings=ds.settings(dict(localStrength=strength,localGuidance=guidance))
                    client.generate_image("Keep the cave", "432x768", "owner", ["source.webp"], output)
            jobs=[json.loads(line) for line in client.proc.stdin.getvalue().splitlines()]
            self.assertEqual([(j["localStrength"],j["localGuidance"]) for j in jobs],[(.2,3.5),(.6,9.0)])
            self.assertEqual([j["reference"] for j in jobs],["source.webp","source.webp"])
