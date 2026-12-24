"""Exercise progressive storyboard placement in the production browser JavaScript."""
from pathlib import Path
import shutil
import subprocess
import unittest


class LiveStoryboardTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Optional Node.js unavailable")
    def test_live_storyboard_polling_and_artwork(self):
        result = subprocess.run(
            ["node", str(Path(__file__).with_name("test_live_storyboard_ui.js"))],
            capture_output=True, text=True, timeout=20,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
