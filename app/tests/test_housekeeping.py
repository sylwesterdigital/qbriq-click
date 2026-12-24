"""Never reclaim project data, an active release, or shared/rollback environments."""
import json
from pathlib import Path
import shutil
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from deploy import housekeeping as hk, install


class HousekeepingTests(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.base = Path(t.name).resolve()
        self.release_root = self.base / "releases"
        self.runtime_root = self.base / "runtimes"
        self.stage = self.base / "stage"
        self.live, self.prev = self.base / "current", self.base / "previous"
        for folder in (self.release_root, self.runtime_root, self.stage):
            folder.mkdir()
        (self.stage / "version.json").write_text("{}")
        (self.stage / "studio.py").write_text("")
        self.paths = [("release", self.base), ("Python runtime", self.runtime_root), ("test", self.base)]
        self.logs = []

    def release(self, n, *, env=None, verified=True):
        p = self.release_root / ("v0.2." + str(n))
        p.mkdir()
        (p / "version.json").write_text(json.dumps({"project": "qbriq-click", "version": f"0.2.{n}"}))
        (p / "studio.py").write_text("# code")
        if verified:
            (p / ".manifest-hash").write_text("a" * 64)
        if env:
            (p / ".venv").symlink_to(env)
        return p

    def runtime(self, n):
        env = self.runtime_root / f"python-{n}"
        env.mkdir()
        (env / "pyvenv.cfg").write_text("home = /usr/bin\n")
        return env

    def inventory(self):
        return hk.candidates(self.base, self.release_root, self.live, self.prev, self.stage, "0.2.87")

    def recover(self):
        return hk.recover(self.paths, self.base, self.release_root, self.live, self.prev, self.stage,
                          "0.2.87", lambda text, level: self.logs.append((level, text)))

    def test_current_previous_and_chained_runtime_owners_protected(self):
        env = self.runtime(1)
        owner = self.release(80, env=env)
        chain = self.release(81, env=owner / ".venv")
        previous = self.release(85, env=chain / ".venv")
        current = self.release(86, env=env)
        self.live.symlink_to(current)
        self.prev.symlink_to(previous)
        retired = self.release(82)
        pending = self.release(87)
        unused = self.runtime(2)
        self.assertEqual(self.inventory(), ([retired], [unused]))
        for p in (owner, chain, previous, current, pending, env):
            self.assertTrue(p.exists())

    def test_retired_dependants_removed_before_owner(self):
        owner = self.release(80)
        (owner / ".venv").mkdir()
        dependent = self.release(81, env=owner / ".venv")
        self.live.symlink_to(self.release(86))
        self.assertEqual(self.inventory()[0], [dependent])
        shutil.rmtree(dependent)
        self.assertEqual(self.inventory()[0], [owner])

    def test_unknown_release_contents_and_runtime_kept(self):
        env = self.runtime(1)
        unknown = self.release(80, env=env, verified=False)
        extra = self.release(81)
        (extra / "operator-notes.txt").write_text("do not delete")
        outside = self.base / "data"
        outside.mkdir()
        (outside / "studio.sqlite").write_text("keep")
        self.live.symlink_to(self.release(86))
        self.assertEqual(self.inventory(), ([], []))
        self.assertTrue(unknown.exists())
        self.assertTrue((extra / "operator-notes.txt").exists())
        self.assertTrue((outside / "studio.sqlite").exists())

    def test_unexpected_symlink_and_mount_fail_closed(self):
        retired = self.release(80)
        self.live.symlink_to(self.release(86))
        alias = self.release_root / "v0.2.79"
        alias.symlink_to(retired)
        self.assertEqual(self.inventory(), ([], []))
        alias.unlink()
        with patch.object(hk, "mount_paths", return_value={retired / "mounted-data"}):
            self.assertEqual(self.inventory(), ([], []))

    def test_low_space_reclaims_one_unused_environment_then_stops(self):
        unused = self.runtime(1)
        active_env = self.runtime(2)
        self.live.symlink_to(self.release(86, env=active_env))
        retired = self.release(80)
        data, backup = self.base / "data", self.base / "backups"
        data.mkdir()
        backup.mkdir()
        for p in (data, backup):
            (p / "sentinel").write_text("keep")
        def usage(path):
            return SimpleNamespace(free=900*1024**2 if unused.exists() else 2*1024**3)
        with patch.object(shutil, "disk_usage", side_effect=usage):
            self.assertIsNone(self.recover())
        self.assertFalse(unused.exists())
        for p in (active_env, retired, data / "sentinel", backup / "sentinel"):
            self.assertTrue(p.exists())
        self.assertTrue(any("Storage reclaimed" in msg for _, msg in self.logs))

    def test_low_space_can_reclaim_old_embedded_runtime_and_preserve_current(self):
        previous = self.release(85)
        current = self.release(86)
        self.live.symlink_to(current)
        self.prev.symlink_to(previous)
        old = self.release(80)
        (old / ".venv").mkdir()
        def usage(path):
            return SimpleNamespace(free=900*1024**2 if old.exists() else 2*1024**3)
        with patch.object(shutil, "disk_usage", side_effect=usage):
            self.assertIsNone(self.recover())
        self.assertFalse(old.exists())
        self.assertEqual(self.live.resolve(), current)
        self.assertEqual(self.prev.resolve(), previous)

    def test_healthy_volume_not_pruned_and_no_candidates_reports_block(self):
        self.live.symlink_to(self.release(86))
        retired = self.release(80)
        with patch.object(shutil, "disk_usage", return_value=SimpleNamespace(free=2*1024**3)):
            self.assertIsNone(self.recover())
        self.assertTrue(retired.exists())
        with patch.object(shutil, "disk_usage", return_value=SimpleNamespace(free=900*1024**2)), \
                patch.object(hk, "low_devices", return_value={-1}):
            self.assertIn("Insufficient physical disk space", self.recover())
        self.assertTrue(retired.exists())
        self.assertTrue(any("No more eligible" in msg for _, msg in self.logs))

    def test_read_only_preflight_never_prunes(self):
        with patch.object(install, "check_update_space", return_value="low space"), \
                patch.object(install, "candidates", return_value=([], [])), \
                patch.object(install, "recover") as recover:
            install.check_storage(self.stage.parent, "0.2.87")
            recover.assert_not_called()

    def test_unrecoverable_storage_exits_before_provisioning(self):
        with patch.object(install, "check_update_space", return_value="low space"), \
                patch.object(install, "recover", return_value="low space"):
            with self.assertRaisesRegex(install.StorageBlocked, "low space"):
                install.check_storage(self.stage.parent, "0.2.87", reclaim=True)


if __name__ == "__main__":
    unittest.main()
