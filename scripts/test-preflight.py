"""Check the release guard using synthetic Compose settings and temporary files."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy"))
from preflight import check


class TestPreflight(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name) / "secrets"
        self.services = {
            "db": {"network_mode": "none"}, "core": {},
            "gateway": {"ports": [{"target": 18090, "host_ip": "127.0.0.1"}]}}
        self.config = {"services": self.services, "volumes": {
            name: {"name": "rc_" + name} for name in ("database", "storage")}}

    def test_volume_guard(self):
        check(self.config, {"unrelated_database"}, self.folder)
        for volume in ("rc_storage", "rc_database"):
            with self.assertRaisesRegex(ValueError, "Persistent"):
                check(self.config, {volume}, self.folder)
        self.assertFalse(self.folder.exists())

    def test_secrets(self):
        self.folder.mkdir()
        with self.assertRaises(ValueError):
            check(self.config, set(), self.folder)
        for name in ("postgres_password", "owner_password", "api_key"):
            (self.folder / name).write_text("test")
            (self.folder / name).chmod(0o444)
        check(self.config, {"rc_database"}, self.folder)
        key = self.folder / "api_key"
        key.chmod(0o666)
        with self.assertRaises(ValueError):
            check(self.config, set(), self.folder)
        key.unlink()
        key.symlink_to("owner_password")
        with self.assertRaises(ValueError):
            check(self.config, set(), self.folder)

    def test_bindings(self):
        for service in ("core", "db"):
            self.services[service]["ports"] = [{"target": 8090}]
            with self.assertRaises(ValueError):
                check(self.config, set(), self.folder)
            del self.services[service]["ports"]
        self.services["gateway"]["ports"][0]["host_ip"] = "0.0.0.0"
        with self.assertRaises(ValueError):
            check(self.config, set(), self.folder)


if __name__ == "__main__":
    unittest.main()
