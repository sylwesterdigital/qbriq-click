"""Low-capacity updates must stop before provisioning or the regression suite."""
import ast
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import re
import shutil
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import disk_preflight as disk
from deploy import install


class DiskPreflightTests(unittest.TestCase):
    def setUp(self):
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.root = Path(holder.name).resolve()

    def test_low_space_deduplicates_volumes_and_names_capacity(self):
        sentinel = self.root / "project"
        sentinel.write_text("keep")
        with patch.object(shutil, "disk_usage", return_value=SimpleNamespace(free=256 * 1024**2)) as usage:
            problem = disk.check_update_space(self.root, self.root / "new" / "runtime", self.root)
            usage.assert_called_once()
        self.assertIn("0.25 GiB available", problem)
        self.assertIn("1.00 GiB free", problem)
        self.assertIn("release/Python runtime/test temporary files", problem)
        self.assertEqual(sentinel.read_text(), "keep")
        self.assertFalse((self.root / "new").exists())

    def test_boundary_and_recovery(self):
        paths = [("runtime", self.root / "not-yet-created")]
        with patch.object(shutil, "disk_usage", side_effect=[
            SimpleNamespace(free=disk.MIN_FREE-1),
            SimpleNamespace(free=disk.MIN_FREE),
        ]):
            self.assertIsNotNone(disk.space_problem(paths))
            self.assertIsNone(disk.space_problem(paths))

    def test_measurement_error_blocks(self):
        with patch.object(shutil, "disk_usage", side_effect=OSError("unavailable")):
            self.assertIn("cannot measure", disk.check_update_space(self.root, self.root, self.root))

    def test_temp_unavailable_blocks(self):
        with patch.object(tempfile, "gettempdir", side_effect=OSError("no temp")):
            self.assertIn("no writable temporary directory", disk.check_update_space(self.root, self.root))

    def test_cli_stops_before_tests(self):
        output = StringIO()
        with patch.object(shutil, "disk_usage", return_value=SimpleNamespace(free=256*1024**2)), redirect_stdout(output):
            self.assertEqual(disk.main([str(self.root), str(self.root / "venv")]), 75)
        self.assertIn("0.25 GiB", output.getvalue())
        self.assertIn("Regression suite not started", output.getvalue())
        self.assertFalse((self.root / "venv").exists())

    def test_deployment_staging_does_not_copy_when_disk_full(self):
        stage = self.root / "stage"
        stage.mkdir()
        (stage / "manifest.json").write_text("{}")
        with patch.object(install, "REL", self.root / "releases"), patch.object(install, "BASE", self.root), \
                patch.object(install, "check_update_space", return_value="Insufficient physical disk space"), \
                patch.object(install.shutil, "copytree") as copy, patch.object(install, "select_runtime") as runtime:
            with self.assertRaisesRegex(Exception, "Insufficient physical disk space"):
                install.prepare_release(stage, "0.2.86")
            copy.assert_not_called()
            runtime.assert_not_called()

    def test_watcher_read_only_check_and_recovery(self):
        watcher = Path(__file__).resolve().parents[2] / "watch-updates.sh"
        if not watcher.exists():
            self.skipTest("Standalone watcher not deployed on the server")
        code = re.search(r"<<'QBRIQ_PY'\n(.*?)\nQBRIQ_PY\n", watcher.read_text(), re.S)[1]
        tree = ast.parse(code)
        selected = [node for node in tree.body if
                    isinstance(node, ast.FunctionDef) and node.name == "update_space_problem"
                    or isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "UPDATE_MIN_FREE" for t in node.targets)]
        ns = dict(STATE=self.root, Path=Path, tempfile=tempfile, shutil=shutil)
        exec(compile(ast.Module(body=selected, type_ignores=[]), str(watcher), "exec"), ns)
        check = ns["update_space_problem"]
        with patch.object(tempfile, "gettempdir", return_value=str(self.root)), \
                patch.object(shutil, "disk_usage", side_effect=[
                    SimpleNamespace(free=256*1024**2),
                    SimpleNamespace(free=disk.MIN_FREE),
                ]) as usage:
            self.assertIn("0.25 GiB", check())
            self.assertIsNone(check())
            self.assertEqual(usage.call_count, 2)


if __name__ == "__main__":
    unittest.main()
