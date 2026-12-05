"""Publish the tested sign-in assets while preserving each Firebase site's configuration."""
import gzip
import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen


API = "https://firebasehosting.googleapis.com/v1beta1/"
SITES = ("bunny-geo-signin-test-mhsb", "bunny-geo-login-mhsb")
SCRIPT_SRC = re.compile(rb'<script [^>]*src="(/assets/[\w.-]+\.js)"')


def api(url, method="GET", body=None):
    if not url.startswith(API):
        raise ValueError("Unexpected Firebase API URL")
    data = None if body is None else json.dumps(body).encode()
    return json.loads(send(url, method, data, "application/json"))


def send(url, method, data, content_type):
    req = Request(url, method=method, data=data, headers={"Content-Type": content_type})
    req.add_unredirected_header("Authorization", "Bearer " + os.environ["HOSTING_TOKEN"])
    with urlopen(req, timeout=30) as response:
        return response.read()


def files(version):
    entries = {}
    page = ""
    while True:
        result = api(API + version + "/files?" + urlencode({"pageSize": 1000, "pageToken": page}))
        for item in result.get("files", []):
            entries[item["path"]] = item["hash"]
        page = result.get("nextPageToken")
        if not page:
            return entries


def check_publisher(project):
    permissions = ["firebasehosting.sites.get", "firebasehosting.sites.update"]
    response = send(f"https://cloudresourcemanager.googleapis.com/v1/projects/{project}:testIamPermissions",
                    "POST", json.dumps({"permissions": permissions}).encode(), "application/json")
    if set(json.loads(response).get("permissions", [])) != set(permissions):
        raise RuntimeError("The workflow identity needs Firebase Hosting publishing access")
    print("- Verified Firebase Hosting read and update permissions for the workflow identity.")


def build_files(root):
    assets = {"/" + p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}
    if "/index.html" not in assets or "/config.json" in assets or any(p.startswith("/__/") for p in assets):
        raise ValueError("Expected a sign-in build without site-managed configuration")
    return assets


def matches(site, assets):
    def public(path):
        with urlopen(f"https://{site}.web.app{path}", timeout=30) as response:
            return response.read()

    # Earlier releases used a different filename for the same JavaScript.
    live_html = public("/index.html")
    live_script = SCRIPT_SRC.search(live_html)
    built_script = SCRIPT_SRC.search(assets["/index.html"])
    if not live_script or not built_script or live_html != assets["/index.html"].replace(built_script[1], live_script[1]):
        return False
    for path, content in assets.items():
        if path == "/index.html":
            continue
        url_path = live_script[1].decode() if path == built_script[1].decode() else path
        try:
            served = public(url_path)
        except HTTPError as error:
            if error.code == 404:
                return False
            raise
        if served != content:
            return False
    return True


def deploy(site, assets, mode, run_number):
    if mode == "check":
        if not matches(site, assets):
            raise RuntimeError(f"{site} differs from the tested sign-in page. No release was created.")
        print(f"- Verified the published sign-in page and assets at {site}.")
        return
    parent = "sites/" + site
    releases = API + parent + "/channels/live/releases"

    def current():
        return api(releases + "?pageSize=1")["releases"][0]["version"]

    previous = current()
    current_name = previous["name"]
    if not current_name.startswith(parent + "/versions/"):
        raise ValueError("Unexpected live version")
    existing = files(current_name)
    if "/config.json" not in existing:
        raise ValueError(f"{site} has no site-specific sign-in configuration")
    last_run = int(previous.get("labels", {}).get("github_run", "0"))
    if last_run > run_number:
        print(f"- {site} already serves newer run {last_run}.")
        return
    if matches(site, assets):
        print(f"- {site} already serves the tested sign-in page.")
        return

    # Carry forward config.json by hash, cached assets and all Hosting rules.
    # Firebase provides /__/ resources independently of our uploaded files.
    manifest = {path: digest for path, digest in existing.items() if not path.startswith("/__/")}
    blobs = {}
    for path, content in assets.items():
        compressed = gzip.compress(content, mtime=0)
        digest = hashlib.sha256(compressed).hexdigest()
        manifest[path] = digest
        blobs[digest] = compressed
    config = previous.get("config", {})
    version = api(API + parent + "/versions", "POST", {
        "config": config, "labels": {"github_run": str(run_number)},
    })["name"]
    if not version.startswith(parent + "/versions/"):
        raise ValueError("Unexpected new version")
    prepared = api(API + version + ":populateFiles", "POST", {"files": manifest})
    for digest in prepared.get("uploadRequiredHashes", []):
        upload = prepared["uploadUrl"]
        if urlsplit(upload).scheme != "https" or urlsplit(upload).netloc != "upload-firebasehosting.googleapis.com":
            raise ValueError("Unexpected Firebase upload host")
        send(upload + "/" + digest, "POST", blobs[digest], "application/octet-stream")
    ready = api(API + version + "?updateMask=status", "PATCH", {"status": "FINALIZED"})
    uploaded = {path: digest for path, digest in files(version).items() if not path.startswith("/__/")}
    if ready["status"] != "FINALIZED" or ready.get("config", {}) != config or uploaded != manifest:
        raise RuntimeError(f"{site} failed verification before publication")
    if current()["name"] != current_name:
        raise RuntimeError(f"{site} changed during deployment")
    result = api(releases + "?" + urlencode({"versionName": version}), "POST", {"message": f"GitHub Actions run {run_number}"})
    if result["version"]["name"] != version or current()["name"] != version:
        raise RuntimeError(f"{site} did not switch to the tested version")
    for delay in (0, 2, 4, 8, 16, 30):
        time.sleep(delay)
        if matches(site, assets):
            break
    else:
        raise RuntimeError(f"{site} has published {version} but is not yet serving its assets")
    print(f"- {site} is serving {version}.")


if __name__ == "__main__":
    root, mode = sys.argv[1:]
    if mode not in ("check", "publish"):
        sys.exit("Expected check or publish")
    check_publisher(os.environ["PROJECT_ID"])
    assets = build_files(Path(root))
    for site in SITES:
        deploy(site, assets, mode, int(os.environ["GITHUB_RUN_NUMBER"]))
