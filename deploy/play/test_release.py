from contextlib import chdir
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import internal
from notes import release_notes
from version import version_code


class TaggedRelease(unittest.TestCase):
    def test_android_version(self):
        self.assertEqual(version_code("v0.0.22"), 25)
        self.assertGreater(version_code("v0.1.0"), version_code("v0.0.999"))
        for tag in ("v0.0.21", "v0.0.022", "v0.0.1000", "v2100.0.0", "main"):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                version_code(tag)

    def test_notes_between_published_releases(self):
        with tempfile.TemporaryDirectory() as repo, chdir(repo):
            def git(*args):
                return subprocess.check_output(["git", *args], text=True).strip()

            def change(path, subject):
                file = Path(path)
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(subject)
                git("add", path)
                git("commit", "-qm", subject)

            git("init", "-q")
            git("config", "user.name", "Test")
            git("config", "user.email", "test@example.com")
            git("config", "commit.gpgSign", "false")
            git("config", "tag.gpgSign", "false")
            change("mobile/engine/study.js", "Earlier version")
            baseline = git("rev-parse", "HEAD")
            change("mobile/engine/study.js", "Keep the study map steady")
            git("tag", "v0.0.22")
            change("README.md", "Document the build process")
            change("mobile/android/app/src/main/Map.kt", "Drag a pin to adjust your answer")
            git("tag", "v0.0.23")
            with patch("notes.LAST_UNTAGGED_COMMIT", baseline):
                self.assertEqual(release_notes("v0.0.23", 24),
                                 "• Drag a pin to adjust your answer\n• Keep the study map steady")
            self.assertEqual(release_notes("v0.0.23", 25), "• Drag a pin to adjust your answer")
            text = "Adjust your answer by dragging the pin.\nThe map stays in place."
            git("tag", "-a", "v0.0.24", "-m", text)
            self.assertEqual(release_notes("v0.0.24", 26), text)
            git("tag", "-a", "v0.0.25", "-m", "x" * 501)
            with self.assertRaisesRegex(ValueError, "500"):
                release_notes("v0.0.25", 26)
            change("mobile/engine/study.js", "a" * 550)
            git("tag", "v0.0.26")
            self.assertEqual(len(release_notes("v0.0.26", 26)), 500)

    def test_internal_release_includes_notes(self):
        call = Mock(side_effect=[{"id": "test"}, {"releases": [
            {"status": "completed", "versionCodes": ["24"]},
        ]}, {"versionCode": 25}, {}, {}])
        with patch("internal.release_notes", return_value="Drag a map pin.") as notes:
            internal.publish(Path("bundle.aab"), 25, "0.0.22", "v0.0.22", call)
        notes.assert_called_once_with("v0.0.22", 24)
        method, track, data = call.call_args_list[3].args
        self.assertEqual((method, track), ("PUT", internal.EDITS + "/test/tracks/internal"))
        self.assertEqual(data["releases"][0]["releaseNotes"], [{"language": "en-GB", "text": "Drag a map pin."}])
        self.assertEqual(call.call_args.args, ("POST", internal.EDITS + "/test:commit"))

    def test_mismatched_bundle_and_retried_tag(self):
        call = Mock()
        with self.assertRaisesRegex(ValueError, "does not match"):
            internal.publish(Path("bundle.aab"), 24, "0.0.21", "v0.0.22", call)
        call.assert_not_called()
        call.side_effect = [{"id": "test"}, {"releases": [
            {"status": "completed", "versionCodes": ["25"]},
        ]}, {}]
        internal.publish(Path("bundle.aab"), 25, "0.0.22", "v0.0.22", call)
        self.assertEqual([c.args[0] for c in call.call_args_list], ["POST", "GET", "DELETE"])
