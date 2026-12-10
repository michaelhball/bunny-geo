"""Publish a signed bunnygeo bundle to Google Play internal testing, or publish a version already on
internal testing to closed testing."""
import json
import os
import re
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import build_opener, HTTPRedirectHandler, Request
from xml.etree import ElementTree

from notes import release_notes
from version import version_code

PACKAGE = "com.agiantbunny.geo"
HOST = "https://androidpublisher.googleapis.com"
EDITS = "/androidpublisher/v3/applications/" + PACKAGE + "/edits"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(method, path, data=None, *, media=False):
    if media:
        payload = data.read_bytes()
        content = "application/octet-stream"
    else:
        payload = json.dumps(data).encode() if data is not None else None
        content = "application/json"
    url = HOST + ("/upload" if media else "") + path
    req = Request(url, method=method, data=payload, headers={
        "Authorization": "Bearer " + os.environ["PLAY_ACCESS_TOKEN"], "Content-Type": content,
    })
    try:
        with build_opener(NoRedirect()).open(req, timeout=180) as response:
            body = response.read()
            return json.loads(body) if body else {}
    except HTTPError as error:
        detail = json.loads(error.read()).get("error", {}).get("message", "") if error.getheader("Content-Type","").startswith("application/json") else ""
        raise RuntimeError(f"Play returned HTTP {error.code} for {method} {path}. {detail}") from None


def release(call, track, code, name, tag, bundle=None):
    """Make version `code` the release on `track` in one Play edit, uploading `bundle` first when given."""
    label = "internal testing" if track == "internal" else "closed testing"
    edit_id = call("POST", EDITS, {})["id"]
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", edit_id):
        raise ValueError("Unexpected Play edit identifier")
    edit = EDITS + "/" + edit_id
    path = edit + "/tracks/" + track
    committed = False
    try:
        releases = call("GET", path).get("releases", [])
        for existing in releases:
            if existing["status"] != "completed":
                raise RuntimeError(f"The {label} track has a release in progress. Finish it in Play Console.")
        current = max((int(v) for r in releases for v in r.get("versionCodes", [])), default=0)
        if current >= code:
            print(f"The {label} track already serves version code {current}.")
            return
        # A track without a release is not the one testers use: Play Console sets up testers
        # with the first release, so automated updates start after it.
        if not current:
            raise RuntimeError(f"Publish the first release on the {label} track '{track}' in Play Console before enabling automated updates.")
        notes = release_notes(tag, current)
        if bundle is not None:
            result = call("POST", edit + "/bundles?uploadType=media", bundle, media=True)
            if int(result["versionCode"]) != code:
                raise RuntimeError("The uploaded bundle has a different version code from the tested build.")
        call("PUT", path, {"track": track, "releases": [{
            "name": name, "versionCodes": [str(code)], "status": "completed",
            "releaseNotes": [{"language": "en-GB", "text": notes}],
        }]})
        call("POST", edit + ":commit")
        committed = True
        print(f"Published {PACKAGE} {name} ({code}) to {label}.\n{notes}")
    finally:
        if not committed:
            try:
                call("DELETE", edit)
            except RuntimeError as error:
                print(f"Could not discard the unused Play edit. {error}", file=sys.stderr)


def publish(bundle, code, name, tag, call=request):
    if tag != "v" + name or code != version_code(tag):
        raise ValueError("The tested Android bundle version does not match the release tag")
    release(call, "internal", code, name, tag, bundle)


def promote(tag, closed_track, call=request):
    """Make the version `tag` published to internal testing the release on `closed_track`.

    Closed testing reuses the bundle the internal release uploaded. Play reviews the release
    before closed testers receive it.
    """
    if not re.fullmatch(r"[A-Za-z0-9:_-]+", closed_track) or closed_track in ("internal", "production"):
        raise ValueError("Name the closed testing track, such as alpha")
    release(call, closed_track, version_code(tag), tag[1:], tag)


if __name__ == "__main__":
    if sys.argv[1] == "promote":
        promote(sys.argv[2], sys.argv[3])
        sys.exit()
    manifest = ElementTree.parse(sys.argv[2]).getroot()
    if manifest.attrib["package"] != PACKAGE:
        raise ValueError("Unexpected Play application ID")
    android = "{http://schemas.android.com/apk/res/android}"
    publish(Path(sys.argv[1]), int(manifest.attrib[android + "versionCode"]),
            manifest.attrib[android + "versionName"], sys.argv[3])
