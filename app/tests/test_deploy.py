"""Run installer logic in a sandbox. No external network, systemd or root access."""

import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from deploy import install


class DeployTests(unittest.TestCase):
    def test_reuses_active_runtime_without_installing(self):
        old = install.REL / "v0.2.48"
        env = old / ".venv"
        env.mkdir(parents=True, exist_ok=True)
        install.LIVE.symlink_to(old)
        with patch.object(install, "runtime_healthy", return_value=True), patch.object(install, "run_live") as command:
            self.assertEqual(install.select_runtime(old / "requirements.txt"), env)
            command.assert_not_called()

    def test_incompatible_runtime_provisions_separate_environment(self):
        old = install.REL / "v0.2.48"
        env = old / ".venv"
        env.mkdir(parents=True, exist_ok=True)
        install.LIVE.symlink_to(old)
        with patch.object(install, "runtime_healthy", side_effect=[False, True]), patch.object(install, "run_live") as command:
            new = install.select_runtime(old / "requirements.txt")
            self.assertEqual(new.parent, install.BASE / "runtimes")
            self.assertEqual(command.call_count, 4)
            self.assertTrue(env.is_dir())

    def test_whisper_service_environment(self):
        service = install.unit(False)
        self.assertIn(f"Environment=PERSONAS_WHISPER_BIN={install.LIVE}/.venv/bin/whisper", service)
        self.assertIn(f"Environment=PATH={install.LIVE}/.venv/bin:", service)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        # macOS temporary paths may start with /var, which resolves to /private/var.
        self.base = Path(temp.name).resolve(strict=True)
        units = {name: self.base / (name + ".service") for name in install.UNITS}
        variables = dict(
            BASE=self.base,
            REL=self.base / "releases",
            DATA=self.base / "data",
            LIVE=self.base / "current",
            PREV=self.base / "previous",
            SITE=self.base / "site",
            ENABLED=self.base / "enabled",
            UNITS=units,
            PORT_FILE=self.base / ".backend-port",
        )
        for module, name, value in [(install, k, v) for k, v in variables.items()]:
            mocked = patch.object(module, name, value)
            mocked.start()
            self.addCleanup(mocked.stop)
        for name in ["run", "certificate", "health", "reload_nginx", "check_tls_listener"]:
            mocked = patch.object(install, name)
            mocked.start()
            self.addCleanup(mocked.stop)
        install.REL.mkdir()
        install.DATA.mkdir()
        for n in range(1, 4):
            dest = install.REL / f"v0.1.{n}"
            dest.mkdir()
            (dest / "version.json").write_text(json.dumps(dict(version=f"0.1.{n}")))

    @patch("builtins.print")
    def test_roll_forward_and_restore(self, output):
        a, b, c = sorted(install.REL.iterdir())
        install.activate(a)
        install.activate(b)
        self.assertEqual(install.PREV.resolve(), a)
        self.assertEqual(install.LIVE.resolve(), b)
        self.assertTrue(install.ENABLED.is_symlink())
        install.health.side_effect = RuntimeError("unhealthy")
        with self.assertRaisesRegex(RuntimeError, "unhealthy"):
            install.activate(c)
        self.assertEqual(install.LIVE.resolve(), b)
        self.assertEqual(install.PREV.resolve(), a)
        self.assertEqual(install.SITE.read_text(), install.TLS)
        self.assertIn("Environment=QBRIQ_PUBLIC=1", install.UNITS[install.APP].read_text())

    @patch("builtins.print")
    def test_release_with_symlinked_ancestor(self, output):
        alias = self.base / "var"
        alias.symlink_to(self.base, target_is_directory=True)
        with patch.object(install, "REL", alias / "releases"):
            a, b, c = sorted(install.REL.iterdir())
            install.activate(a)
            install.activate(b)
            install.activate(b)
            self.assertEqual(install.PREV.resolve(), a.resolve())
            install.health.side_effect = RuntimeError("unhealthy")
            with self.assertRaisesRegex(RuntimeError, "unhealthy"):
                install.activate(c)
            self.assertEqual(install.LIVE.resolve(), b.resolve())
            self.assertEqual(install.PREV.resolve(), a.resolve())

    def test_plain_step_logging(self):
        import io
        from contextlib import redirect_stdout
        output = io.StringIO()
        with redirect_stdout(output):
            install.progress("Checking dependencies")
        self.assertIn("[STEP ] Checking dependencies", output.getvalue())
        self.assertNotIn("\033[34m", output.getvalue())

    def test_port_selection_does_not_take_occupied_port(self):
        with patch.object(install, "PORT_FILE", self.base / ".backend-port"), \
             patch.object(install, "PORT", 18767), \
             patch.object(install, "port_available", side_effect=lambda port: port != 18767):
            install.select_backend_port()
            self.assertEqual(install.PORT, 18768)
            install.persist_backend_port()
            self.assertEqual((self.base / ".backend-port").read_text(), "18768\n")

    def test_existing_port_is_preserved(self):
        config = self.base / ".backend-port"
        config.write_text("18812\n")
        with patch.object(install, "PORT_FILE", config), patch.object(install, "PORT", 18767):
            install.select_backend_port()
            self.assertEqual(install.PORT, 18812)
            self.assertIn("18812", install.unit(False))

    def test_symlinked_port_configuration_is_rejected(self):
        config = self.base / ".backend-port"
        config.symlink_to(self.base / "data")
        with patch.object(install, "PORT_FILE", config):
            with self.assertRaisesRegex(RuntimeError, "symlinked"):
                install.select_backend_port()

    def test_existing_inactive_service_occupied_port_migrates(self):
        service = install.UNITS[install.APP]
        service.write_text(install.MARK + "\nExecStart=/app/gunicorn --bind 127.0.0.1:18767 --workers 1\n")
        install.PORT_FILE.write_text("18767\n")
        with patch.object(install, "PORT", 18767), \
             patch.object(install, "port_available", side_effect=lambda port: port != 18767):
            install.select_backend_port()
            self.assertEqual(install.PORT, 18768)
            self.assertEqual(install.PORT_FILE.read_text(), "18767\n")
            install.persist_backend_port()
            self.assertEqual(install.PORT_FILE.read_text(), "18768\n")

    def test_active_managed_service_uses_own_port(self):
        install.UNITS[install.APP].write_text(
            install.MARK + "\nExecStart=/app/gunicorn --bind 127.0.0.1:18767 --workers 1\n"
        )
        with patch.object(install, "PORT", 18767), \
             patch.object(install, "port_available", return_value=False), \
             patch.object(install, "managed_service_active", return_value=True), \
             patch.object(install, "verified_qbriq_listener", return_value=True):
            install.select_backend_port()
            self.assertEqual(install.PORT, 18767)

    def test_active_service_foreign_listener_migrates(self):
        install.UNITS[install.APP].write_text(
            install.MARK + "\nExecStart=/app/gunicorn --bind 127.0.0.1:18767 --workers 1\n"
        )
        with patch.object(install, "PORT", 18767), \
             patch.object(install, "port_available", side_effect=lambda port: port != 18767), \
             patch.object(install, "managed_service_active", return_value=True), \
             patch.object(install, "verified_qbriq_listener", return_value=False):
            install.select_backend_port()
            self.assertEqual(install.PORT, 18768)

    def test_reject_outside_or_linked_target(self):
        outside = self.base / "outside"
        outside.mkdir()
        linked = install.REL / "v9.9.9"
        linked.symlink_to(outside, target_is_directory=True)
        for dest in (outside, linked, install.REL / "missing"):
            with self.subTest(dest=dest), self.assertRaisesRegex(RuntimeError, "Invalid release target"):
                install.point(install.LIVE, dest)
        self.assertFalse(install.LIVE.is_symlink())

    def test_domain_and_site_isolation(self):
        with patch.object(
            install.socket,
            "getaddrinfo",
            return_value=[(install.socket.AF_INET, None, None, None, ("192.0.2.1", 443))],
        ):
            with patch.dict(install.os.environ, QBRIQ_EXPECTED_IP="192.0.2.2"):
                with self.assertRaises(RuntimeError):
                    install.dns()
        install.SITE.write_text("# unmanaged\n")
        with self.assertRaises(RuntimeError):
            install.check_managed()
        self.assertIn("server_name qbriq.click;", install.TLS)
        self.assertIn("127.0.0.1:18767", install.TLS)

    def test_verify_staged_files(self):
        d = self.base / "app"
        d.mkdir()
        f = d / "version.json"
        f.write_text('{"version":"0.1.0"}')
        m = {
            "project": "qbriq-click",
            "version": "0.1.0",
            "sha256": {"app/version.json": hashlib.sha256(f.read_bytes()).hexdigest()},
        }
        (self.base / "manifest.json").write_text(json.dumps(m))
        install.verify(self.base, "0.1.0")
        f.write_text('{"version": "0.1.0"}')
        with self.assertRaises(RuntimeError):
            install.verify(self.base, "0.1.0")



class TLSPreflightTests(unittest.TestCase):
    def test_missing_certificate_requires_repair(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(install, 'CERT', Path(folder)):
            valid, reason = install.certificate_valid()
            self.assertFalse(valid)
            self.assertIn('missing', reason)

    def test_dry_run_never_activates_or_installs(self):
        with patch.object(install, 'dns'), patch.object(install, 'select_backend_port'), \
             patch.object(install, 'check_managed'), patch.object(install, 'certificate_valid', return_value=(False, 'expired')), \
             patch.object(install, 'run'), patch.object(install, 'activate') as activate, \
             patch.object(install, 'packages') as packages, patch.object(install, 'certificate') as certificate:
            install.dry_run()
            activate.assert_not_called()
            packages.assert_not_called()
            certificate.assert_not_called()

    def test_dry_run_detects_invalid_nginx_configuration(self):
        with patch.object(install, 'dns'), patch.object(install, 'select_backend_port'), \
             patch.object(install, 'check_managed'), patch.object(install.shutil, 'which', return_value='/usr/sbin/nginx'), \
             patch.object(install, 'run', side_effect=RuntimeError('nginx -t failed')):
            with self.assertRaisesRegex(RuntimeError, 'nginx -t failed'):
                install.dry_run()
