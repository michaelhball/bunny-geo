"""Promote a signed bunnygeo bundle to the Google Play internal track."""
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


def publish(bundle, code, name, tag, call=request):
    if tag != "v" + name or code != version_code(tag):
        raise ValueError("The tested Android bundle version does not match the release tag")
    edit_id = call("POST", EDITS, {})["id"]
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", edit_id):
        raise ValueError("Unexpected Play edit identifier")
    edit = EDITS + "/" + edit_id
    track = edit + "/tracks/internal"
    committed = False
    try:
        releases = call("GET", track).get("releases", [])
        for release in releases:
            if release["status"] != "completed":
                raise RuntimeError("The internal track has a release in progress. Finish it in Play Console.")
        current = max((int(v) for r in releases for v in r.get("versionCodes", [])), default=0)
        if current >= code:
            print(f"Internal testing already serves version code {current}.")
            return
        if not current:
            raise RuntimeError("Publish the first internal release in Play Console before enabling automated updates.")
        notes = release_notes(tag, current)
        result = call("POST", edit + "/bundles?uploadType=media", bundle, media=True)
        if int(result["versionCode"]) != code:
            raise RuntimeError("The uploaded bundle has a different version code from the tested build.")
        call("PUT", track, {"track": "internal", "releases": [{
            "name": name, "versionCodes": [str(code)], "status": "completed",
            "releaseNotes": [{"language": "en-GB", "text": notes}],
        }]})
        call("POST", edit + ":commit")
        committed = True
        print(f"Published {PACKAGE} {name} ({code}) to internal testing.\n{notes}")
    finally:
        if not committed:
            try:
                call("DELETE", edit)
            except RuntimeError as error:
                print(f"Could not discard the unused Play edit. {error}", file=sys.stderr)


if __name__ == "__main__":
    manifest = ElementTree.parse(sys.argv[2]).getroot()
    if manifest.attrib["package"] != PACKAGE:
        raise ValueError("Unexpected Play application ID")
    android = "{http://schemas.android.com/apk/res/android}"
    publish(Path(sys.argv[1]), int(manifest.attrib[android + "versionCode"]),
            manifest.attrib[android + "versionName"], sys.argv[3])
