from contextlib import chdir
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import publish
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

    def test_tag_reaches_internal_testing_only_with_notes(self):
        call = Mock(side_effect=[
            {"id": "first"}, {"releases": [{"status": "completed", "versionCodes": ["25"]}]}, {"versionCode": 26}, {}, {},
        ])
        with patch("publish.release_notes", side_effect=lambda tag, code: {25: "Drag a map pin."}[code]):
            publish.publish(Path("bundle.aab"), 26, "0.0.23", "v0.0.23", call)
        steps = [c.args[:2] for c in call.call_args_list]
        self.assertEqual(steps, [
            ("POST", publish.EDITS), ("GET", publish.EDITS + "/first/tracks/internal"),
            ("POST", publish.EDITS + "/first/bundles?uploadType=media"), ("PUT", publish.EDITS + "/first/tracks/internal"),
            ("POST", publish.EDITS + "/first:commit"),
        ])
        internal = call.call_args_list[3].args[2]
        self.assertEqual(internal["releases"][0]["releaseNotes"], [{"language": "en-GB", "text": "Drag a map pin."}])

    def test_retried_tag_skips_the_internal_release_already_out(self):
        call = Mock(side_effect=[{"id": "first"}, {"releases": [{"status": "completed", "versionCodes": ["26"]}]}, {}])
        publish.publish(Path("bundle.aab"), 26, "0.0.23", "v0.0.23", call)
        self.assertEqual([c.args[0] for c in call.call_args_list], ["POST", "GET", "DELETE"])
        self.assertFalse(any(c.kwargs.get("media") for c in call.call_args_list))

    def test_promote_reaches_closed_testing_with_the_uploaded_bundle(self):
        call = Mock(side_effect=[{"id": "second"}, {"releases": [{"status": "completed", "versionCodes": ["24"]}]}, {}, {}])
        with patch("publish.release_notes", side_effect=lambda tag, code: {24: "Drag a map pin.\nKeep the map steady."}[code]):
            publish.promote("v0.0.23", "alpha", call)
        self.assertEqual([c.args[:2] for c in call.call_args_list], [
            ("POST", publish.EDITS), ("GET", publish.EDITS + "/second/tracks/alpha"),
            ("PUT", publish.EDITS + "/second/tracks/alpha"), ("POST", publish.EDITS + "/second:commit"),
        ])
        self.assertFalse(any(c.kwargs.get("media") for c in call.call_args_list))
        closed = call.call_args_list[2].args[2]
        # Closed testers on an older version get the notes since their version.
        self.assertEqual(closed["track"], "alpha")
        self.assertEqual(closed["releases"][0]["name"], "0.0.23")
        self.assertEqual(closed["releases"][0]["versionCodes"], ["26"])
        self.assertEqual(closed["releases"][0]["releaseNotes"], [{"language": "en-GB", "text": "Drag a map pin.\nKeep the map steady."}])

    def test_closed_track_without_a_release_or_with_one_in_progress_stops(self):
        for releases, message in [([], "first release on the closed testing track 'alpha'"),
                                  ([{"status": "draft", "versionCodes": ["25"]}], "in progress")]:
            with self.subTest(message=message):
                call = Mock(side_effect=[{"id": "second"}, {"releases": releases}, {}])
                with self.assertRaisesRegex(RuntimeError, message):
                    publish.promote("v0.0.23", "alpha", call)
                self.assertEqual(call.call_args.args, ("DELETE", publish.EDITS + "/second"))

    def test_mismatched_bundle_and_track_names(self):
        call = Mock()
        with self.assertRaisesRegex(ValueError, "does not match"):
            publish.publish(Path("bundle.aab"), 24, "0.0.21", "v0.0.22", call)
        for track in ("", "internal", "production", "alpha/../x"):
            with self.subTest(track=track), self.assertRaisesRegex(ValueError, "closed testing track"):
                publish.promote("v0.0.22", track, call)
        with self.assertRaises(ValueError):
            publish.promote("main", "alpha", call)
        call.assert_not_called()
