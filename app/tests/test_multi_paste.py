"""Offline timeline multi-clip clipboard regression."""
from pathlib import Path
import shutil
import subprocess
import unittest


class MultiPasteTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Optional Node.js unavailable")
    def test_batch_copy_and_paste_modes(self):
        proc = subprocess.run(["node", str(Path(__file__).with_name("test_multi_paste_ui.js"))],
                              capture_output=True, text=True, timeout=15)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
