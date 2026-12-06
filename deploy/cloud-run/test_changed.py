import subprocess
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "changes.sh"


class ChangedPaths(unittest.TestCase):
    def test_push_boundaries(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=root, text=True).strip()

            def commit(path):
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).touch()
                git("add", "--all")
                git("commit", "-qm", "test change")
                return git("rev-parse", "HEAD")

            def changed(before, after, target="cloud-run"):
                return subprocess.check_output(["bash", SCRIPT, before, after, target], cwd=root, text=True).strip()

            git("init", "-q")
            git("config", "user.email", "test@example.com")
            git("config", "user.name", "Test")
            first = commit("README.md")
            app = commit("src/study.tsx")
            mobile = commit("mobile/android/example")
            docs = commit("API.md")
            self.assertEqual(changed("0" * 40, first), "true")
            self.assertEqual(changed(first, docs), "true")
            self.assertEqual(changed(app, docs), "false")
            self.assertEqual(changed(mobile, docs), "false")
            git("rm", "-q", "src/study.tsx")
            removed = commit("mobile/ios/example")
            self.assertEqual(changed(docs, removed), "true")
            self.assertEqual(changed(first, removed, "signin"), "false")
            workflow = commit(".github/workflows/ci.yml")
            self.assertEqual(changed(removed, workflow, "signin-workflow"), "true")
            self.assertEqual(changed(removed, workflow, "signin"), "false")
            login = commit("deploy/signin/signin.js")
            self.assertEqual(changed(workflow, login), "false")
            self.assertEqual(changed(workflow, login, "signin"), "true")
            icon = commit("mobile/play/icon-512.png")
            self.assertEqual(changed(login, icon, "signin"), "true")
            self.assertEqual(changed(first, app, "android"), "false")
            self.assertEqual(changed(workflow, login, "android"), "false")
            self.assertEqual(changed(docs, removed, "android"), "false")
            self.assertEqual(changed(app, mobile, "android"), "true")
            shared = commit("server/store.mjs")
            self.assertEqual(changed(icon, shared, "android"), "true")
            cities = commit("src/cityCountries.json")
            self.assertEqual(changed(shared, cities, "android"), "true")
