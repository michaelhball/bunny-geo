import gzip
import hashlib
import unittest
from unittest.mock import patch

import release


class SignInRelease(unittest.TestCase):
    def test_publisher_requires_read_and_update(self):
        with patch("release.send", return_value=b'{"permissions":["firebasehosting.sites.get"]}') as send:
            with self.assertRaisesRegex(RuntimeError, "publishing access"):
                release.check_publisher("test")
            send.return_value = b'{"permissions":["firebasehosting.sites.get","firebasehosting.sites.update"]}'
            release.check_publisher("test")

    def test_check_and_stale_runs_never_publish(self):
        previous = {"name": "sites/test/versions/old", "labels": {"github_run": "18"}}
        with patch("release.api", return_value={"releases": [{"version": previous}]}) as api, \
                patch("release.files", return_value={"/config.json": "original"}), \
                patch("release.matches", return_value=False) as matches:
            release.deploy("test", {}, "publish", 17)
            matches.assert_not_called()
            with self.assertRaisesRegex(RuntimeError, "No release was created"):
                release.deploy("test", {}, "check", 19)
            matches.return_value = True
            release.deploy("test", {}, "publish", 20)
            self.assertTrue(all(len(call.args) == 1 for call in api.call_args_list))

    def test_changed_page_preserves_site_settings_and_publishes_last(self):
        old, new = "sites/test/versions/old", "sites/test/versions/new"
        config = {"headers": [{"glob": "**", "headers": {"X-Frame-Options": "DENY"}}]}
        existing = {"/config.json": "original", "/assets/old.js": "cached", "/__/firebase/init.js": "managed"}
        asset = b"new sign-in"
        digest = hashlib.sha256(gzip.compress(asset, mtime=0)).hexdigest()
        manifest = {"/config.json": "original", "/assets/old.js": "cached", "/index.html": digest}
        live = old
        mutations = []

        def api(url, method="GET", body=None):
            nonlocal live
            if method == "GET":
                return {"releases": [{"version": {"name": live, "config": config}}]}
            mutations.append(method)
            if url.endswith("/versions"):
                self.assertEqual(body, {"config": config, "labels": {"github_run": "19"}})
                return {"name": new}
            if url.endswith(":populateFiles"):
                self.assertEqual(body, {"files": manifest})
                return {"uploadUrl": "https://upload-firebasehosting.googleapis.com/upload/test",
                        "uploadRequiredHashes": [digest]}
            if method == "PATCH":
                return {"status": "FINALIZED", "config": config}
            self.assertIn("/channels/live/releases?versionName=", url)
            live = new
            return {"version": {"name": new}}

        with patch("release.api", api), patch("release.files", side_effect=[existing, manifest]), \
                patch("release.matches", side_effect=[False, True]), patch("release.send") as send:
            release.deploy("test", {"/index.html": asset}, "publish", 19)
            self.assertEqual(gzip.decompress(send.call_args.args[2]), asset)
            self.assertEqual(mutations, ["POST", "POST", "PATCH", "POST"])
