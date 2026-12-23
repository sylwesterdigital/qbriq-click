"""Offline export-range editor regression (no browser or provider calls)."""
from pathlib import Path
import shutil
import subprocess
import unittest


class ExportRangeUITests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Optional Node.js unavailable")
    def test_timeline_export_markers(self):
        proc = subprocess.run(["node", str(Path(__file__).with_suffix(".js"))],
                              capture_output=True, text=True, timeout=15)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
