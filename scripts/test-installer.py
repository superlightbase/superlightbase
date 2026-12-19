"""Exercise installer guards without touching Docker or the network."""
from pathlib import Path
import os
import re
import socket
import tempfile
import unittest
from unittest.mock import patch

import install


class InstallerTests(unittest.TestCase):
    def test_compose(self):
        source = (Path(__file__).resolve().parents[1] / "compose.yaml").read_text()
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "compose.yaml"
            path.write_text(source)
            install.configure(path, "superlightbase", 8443, 18090)
            self.assertEqual(path.read_text(), source)
            install.configure(path, "demo", 28444, 28191)
            data = path.read_text()
            for fragment in ("name: demo", "image: demo/core:", "127.0.0.1:28191:18090",
                             "}:28444:8443", "127.0.0.1:18090/health"):
                self.assertIn(fragment, data)

    def test_registry_image(self):
        source = (Path(__file__).resolve().parents[1] / "compose.yaml").read_text()
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "compose.yaml"
            # The installer downloads a pinned release, while Compose tracks development.
            pinned, count = re.subn(r"(?m)^(    image: superlightbase/core:)\d+\.\d+\.\d+$",
                                    lambda match: match[1] + install.VERSION, source)
            self.assertEqual(count, 1)
            image = "image: superlightbase/core:" + install.VERSION
            path.write_text(pinned.replace(image, image + "-unexpected"))
            with self.assertRaisesRegex(SystemExit, "Unexpected Core build configuration"):
                install.configure(path, "demo", 28444, 28191, ghcr=True)
            path.write_text(pinned)
            install.configure(path, "demo", 28444, 28191, ghcr=True)
            data = path.read_text()
            self.assertIn("image: " + install.GHCR_IMAGE, data)
            self.assertRegex(install.GHCR_IMAGE, r"^ghcr\.io/superlightbase/core@sha256:[0-9a-f]{64}$")
            self.assertNotIn("build:", data)
            self.assertIn("127.0.0.1:28191:18090", data)

    def test_checksum(self):
        def download(args, **kwargs):
            Path(args[args.index("-o")+1]).write_bytes(b"bad archive")
        cwd = Path.cwd()
        mask = os.umask(0o077)
        try:
            with tempfile.TemporaryDirectory() as temp:
                target = Path(temp) / "new"
                with patch("sys.argv", ["install.py", "--dir", str(target)]), \
                     patch.dict(os.environ), patch("install.check_host"), \
                     patch("subprocess.run", side_effect=download) as run:
                    with self.assertRaisesRegex(SystemExit, "checksum"):
                        install.main()
                    self.assertFalse(target.exists())
                    self.assertEqual(run.call_count, 1)
        finally:
            os.chdir(cwd)
            os.umask(mask)

    def test_existing_path(self):
        with tempfile.TemporaryDirectory() as temp, patch("install.check_host") as check:
            link = Path(temp) / "broken"
            link.symlink_to(Path(temp) / "missing")
            for path in (temp, str(link)):
                with patch("sys.argv", ["install.py", "--dir", path]):
                    with self.assertRaisesRegex(SystemExit, "existing path"):
                        install.main()
            check.assert_not_called()

    @patch("platform.system", return_value="Linux")
    @patch("shutil.which", return_value="/bin/tool")
    @patch.dict(os.environ, {"DOCKER_HOST": "unix:///var/run/docker.sock", "DOCKER_CONTEXT": ""})
    def test_conflicts(self, *unused):
        with patch("install.docker") as docker:
            replies = ["linux/amd64", "--wait-timeout", "", "", ""]
            docker.side_effect = replies + ["demo_database"]
            with self.assertRaisesRegex(SystemExit, "volume"):
                install.check_host("demo", (8443, 18090))
            docker.side_effect = replies[:2] + ["container"]
            with self.assertRaisesRegex(SystemExit, "already exists"):
                install.check_host("demo", (8443, 18090))
            docker.side_effect = replies + [""]
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                sock.listen()
                with self.assertRaises(OSError):
                    install.check_host("demo", (sock.getsockname()[1], 18090))
            docker.side_effect = ["linux/armv7l"]
            with self.assertRaisesRegex(SystemExit, "Unsupported"):
                install.check_host("demo", (8443, 18090))


if __name__ == "__main__":
    unittest.main()
