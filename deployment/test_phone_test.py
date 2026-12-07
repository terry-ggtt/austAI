"""Launcher safety checks; no Docker, school access, or physical device is used."""
import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('phone_test', Path(__file__).with_name('phone_test.py'))
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class PhoneLauncherTests(unittest.TestCase):
    """Exercise device selection, process ownership and non-destructive installation failures."""

    def test_java_packages_away_from_a_running_services_jar(self):
        """Use the staging Maven wrapper and copy only its result to the launcher cache."""
        with TemporaryDirectory() as directory:
            root = Path(directory)
            java = root / 'workspace'
            runtime = root / 'runtime'
            runtime.mkdir()
            inputs = {
                'pom.xml': 'pom', 'mvnw.cmd': 'wrapper', '.mvn/wrapper/maven-wrapper.properties': 'config',
                'src/main/resources/application.properties': 'app', '.env': 'private input',
                'target/backend-java-0.0.1-SNAPSHOT.jar': 'in use',
            }
            for name, content in inputs.items():
                path = java / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding='utf8')

            def package(args, *, cwd, env, timeout, log):
                """Validate the temporary build inputs and produce a disposable packaged JAR."""
                self.assertEqual(cwd.parent, runtime)
                self.assertEqual(args[0], cwd / 'mvnw.cmd')
                self.assertEqual(log, runtime / 'build-java.log')
                self.assertFalse((cwd / '.env').exists())
                self.assertFalse((cwd / 'target').exists())
                for name in ('pom.xml', 'mvnw.cmd', '.mvn/wrapper/maven-wrapper.properties',
                             'src/main/resources/application.properties'):
                    self.assertEqual((cwd / name).read_text(encoding='utf8'), inputs[name])
                result = cwd / 'target/backend-java-0.0.1-SNAPSHOT.jar'
                result.parent.mkdir()
                result.write_bytes(b'new artifact')

            jar = runtime / 'backend.jar'
            with patch.object(app, 'JAVA', java), patch.object(app, 'RUNTIME', runtime), \
                    patch.object(app, 'run', side_effect=package):
                app.build_backend(jar, {})
            self.assertEqual(jar.read_bytes(), b'new artifact')
            self.assertEqual((java / 'target/backend-java-0.0.1-SNAPSHOT.jar').read_text(encoding='utf8'), 'in use')
            self.assertEqual(list(runtime.glob('java-build-*')), [])

    def test_windows_powershell_module_path_is_isolated(self):
        """Do not inherit PowerShell 7 modules into the Windows DPAPI helper."""
        with patch.object(app, 'run', return_value='ok') as run:
            self.assertEqual(app.powershell("'ok'", {'PSModulePath': 'incompatible', 'KEEP': 'value'}), 'ok')
            self.assertNotIn('PSModulePath', run.call_args.kwargs['env'])
            self.assertEqual(run.call_args.kwargs['env']['KEEP'], 'value')

    def test_device_authorization_and_ambiguity(self):
        """Reject absent, unauthorized, offline, multiple, and emulator-only connections."""
        for output in ['', 'List of devices attached\nphone unauthorized', 'phone offline',
                       'one device\ntwo device', 'emulator-5554 device']:
            with self.subTest(output=output), patch.object(app, 'run', return_value=output):
                with self.assertRaises(app.LaunchError):
                    app.select_device('adb')

    def test_explicit_device_and_emulator_detection(self):
        """Select requested phone; reject network-addressed emulator using its property."""
        with patch.object(app, 'run', side_effect=['one device\ntwo device', '0']):
            self.assertEqual(app.select_device('adb', 'two'), 'two')
        with patch.object(app, 'run', side_effect=['localhost:5555 device', '1']):
            with self.assertRaises(app.LaunchError):
                app.select_device('adb')

    def test_device_waits_for_replug_and_phone_confirmation(self):
        """A missing device then an unauthorized device can become ready in one launch."""
        snapshots = ['', 'phone unauthorized', 'phone device', '0']
        with patch.object(app, 'run', side_effect=snapshots) as run, patch.object(app.time, 'sleep') as sleep:
            self.assertEqual(app.select_device('adb', wait_seconds=10), 'phone')
            self.assertEqual(sleep.call_count, 2)
            self.assertEqual(run.call_args.args[0], ['adb', '-s', 'phone', 'shell', 'getprop', 'ro.kernel.qemu'])

    def test_device_wait_keeps_selected_serial_after_disconnect(self):
        """When a pinned phone drops during probing, never switch to another phone."""
        snapshots = ['wanted device', app.LaunchError('disconnected'), 'other device',
                     'other device\nwanted device', '0']
        with patch.object(app, 'run', side_effect=snapshots), patch.object(app.time, 'sleep'):
            self.assertEqual(app.select_device('adb', 'wanted', wait_seconds=10), 'wanted')

    def test_device_timeout_preserves_authorization_diagnosis(self):
        """A phone seen by ADB but still locked has an actionable authorization message."""
        with patch.object(app, 'run', return_value='phone unauthorized'):
            with self.assertRaisesRegex(app.LaunchError, '等待授权'):
                app.select_device('adb', wait_seconds=0)

    def test_install_failure_never_uninstalls(self):
        """Installation failure must not start the app, uninstall it, or retry its data-changing operation."""
        with patch.object(app, 'run', side_effect=['', '', 'usb tcp:8081 tcp:9001\nusb tcp:8001 tcp:9002',
                                                  app.LaunchError('installation failed')]) as run:
            with self.assertRaises(app.LaunchError):
                app.connect_phone('adb', 'phone', {'java_port': 9001, 'agent_port': 9002})
            commands = [call.args[0] for call in run.call_args_list]
            self.assertEqual(sum('install' in c for c in commands), 1)
            self.assertFalse(any('uninstall' in c or 'shell' in c for c in commands))

    def test_missing_mapping_stops_before_install(self):
        """Require confirmed reverse routes before installing a package."""
        with patch.object(app, 'run', side_effect=['', '', '']) as run:
            with self.assertRaises(app.LaunchError):
                app.connect_phone('adb', 'phone', {'java_port': 9001, 'agent_port': 9002})
            self.assertEqual(run.call_count, 3)

    def test_success_requires_activity_acknowledgement(self):
        """A successful install alone must not be reported as a successful app launch."""
        with patch.object(app, 'run', side_effect=['', '', 'usb tcp:8081 tcp:9001\nusb tcp:8001 tcp:9002',
                                                  'Success', 'Error: activity missing']):
            with self.assertRaises(app.LaunchError):
                app.connect_phone('adb', 'phone', {'java_port': 9001, 'agent_port': 9002})

    def test_invalid_process_state_never_terminates(self):
        """Reject forged marker/executable state before even querying Windows processes."""
        with patch.object(app, 'powershell') as ps:
            self.assertFalse(app.owned_process({'pid': 123, 'marker': 'x'}, stop=True))
            self.assertFalse(app.owned_process({'pid': 123, 'marker': 'a' * 32, 'exe': 'explorer.exe'}, stop=True))
            ps.assert_not_called()

    def test_foreign_container_not_started(self):
        """Name collision with another owner must not start, delete, or recreate its container."""
        with patch.object(app, 'container_exists', return_value=True), patch.object(app, 'run', return_value='other') as run:
            with self.assertRaises(app.LaunchError):
                app.ensure_container(app.DB, [])
            self.assertEqual(run.call_count, 1)
            self.assertIn('inspect', run.call_args.args[0])

    def test_health_requires_database_readiness(self):
        """Java identity alone cannot satisfy readiness if its database is unavailable."""
        with patch.object(app, 'http_json', side_effect=[{'service': 'aust-ai-backend'}, {'status': 'DOWN'}]):
            self.assertFalse(app.healthy({'java_port': 9001, 'agent_port': 9002}))


if __name__ == '__main__':
    unittest.main()
