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
        torch = SimpleNamespace(float16="float16")
        with patch.dict(ds.sys.modules, {"torch":torch,
                                        "diffusers":SimpleNamespace(LatentConsistencyModelPipeline=pipeline)}), \
                patch.object(ds, "probe") as probe:
            self.assertIs(ds.load_pipeline(), pipe)
        probe.assert_called_once()
        kwargs = pipeline.from_pretrained.call_args.kwargs
        self.assertIsNone(kwargs["safety_checker"])
        self.assertIsNone(kwargs["feature_extractor"])
        self.assertFalse(kwargs["requires_safety_checker"])
        self.assertTrue(kwargs["local_files_only"])
        self.assertTrue(kwargs["use_safetensors"])
        pipe.to.assert_called_once_with("mps")

    def test_local_image_return_without_checker_metadata(self):
        image = Mock()
        pipeline = Mock(return_value=SimpleNamespace(images=[image], nsfw_content_detected=None))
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

    def test_saved_draft_strips_unsupported_references(self):
        draft=storyboard.normalize_draft(dict(source=[], model=ds.MODEL,refs=True,continuity=True),{})
        self.assertFalse(draft["refs"])
        self.assertFalse(draft["continuity"])
        self.assertEqual(draft["model"],ds.MODEL)
