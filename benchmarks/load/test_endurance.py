import io
import json
from pathlib import Path
import os
import tempfile
import unittest
from unittest.mock import patch

import endurance


class EnduranceTests(unittest.TestCase):
    def test_guard(self):
        with patch.object(Path, "read_text", return_value="71000"), \
             patch("subprocess.check_output", return_value="throttled=0xf0000") as status, \
             patch("shutil.disk_usage") as disk:
            disk.return_value.free = 500 * 1024**2
            self.assertEqual(endurance.guard(), 71)
            status.return_value = "throttled=0xf0001"
            with self.assertRaises(RuntimeError):
                endurance.guard()
            status.return_value = "throttled=0x0"
            with patch.object(Path, "read_text", return_value="80000"):
                with self.assertRaises(RuntimeError):
                    endurance.guard()

    def test_wrong_directory(self):
        with patch.object(Path, "cwd", return_value=Path("/opt/superlightbase")):
            with self.assertRaises(RuntimeError):
                endurance.verify_stack()

    def test_rotation(self):
        def response(uid):
            return io.BytesIO(json.dumps({"user": {"id": uid}, "access_token": "new",
                                          "refresh_token": "next"}).encode())
        users = [{"user": {"id": uid}, "refresh_token": "old"} for uid in ("one", "two")]
        cwd = Path.cwd()
        with tempfile.TemporaryDirectory() as temp, patch("endurance.urlopen") as call:
            try:
                os.chdir(temp)
                Path("sessions").write_text("original")
                call.side_effect = [response("one"), response("wrong")]
                with self.assertRaises(RuntimeError):
                    endurance.rotate(users, None)
                self.assertEqual(Path("sessions").read_text(), "original")
                call.side_effect = [response("one"), response("two")]
                updated = endurance.rotate(users, None)
                self.assertEqual(updated[1]["refresh_token"], "next")
                self.assertEqual(Path("sessions").read_text(), "new\nnew\n")
            finally:
                os.chdir(cwd)


if __name__ == "__main__":
    unittest.main()
