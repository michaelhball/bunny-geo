"""Promote a tested image by digest on the production API and website."""
import json
import os
import re
import subprocess
import sys


def run(*args, output="json"):
    return subprocess.check_output([
        "gcloud", "run", *args, "--quiet", f"--project={os.environ['PROJECT_ID']}",
        f"--region={os.environ['REGION']}", f"--format={output}",
    ], text=True).strip()


def serving(service):
    info = json.loads(run("services", "describe", service))
    traffic = [t for t in info["status"]["traffic"] if t.get("percent", 0)]
    if len(traffic) != 1 or traffic[0]["percent"] != 100:
        raise RuntimeError(f"{service} has a traffic split. Finish that rollout before replacing it.")
    return traffic[0]["revisionName"]


def route(service, revision):
    run("services", "update-traffic", service, f"--to-revisions={revision}=100", output="none")
    if serving(service) != revision:
        raise RuntimeError(f"{service} did not switch to {revision}")


def release(image, run_number):
    repo = f"{os.environ['REGION']}-docker.pkg.dev/{os.environ['PROJECT_ID']}/bunny-geo/app"
    if not re.fullmatch(re.escape(repo) + r"@sha256:[0-9a-f]{64}", image):
        raise ValueError("Expected a bunny geo Artifact Registry image digest.")
    previous = {service: serving(service) for service in ("bunny-geo", "bunny-geo-web")}
    ready = {}
    for service, revision in previous.items():
        spec = json.loads(run("revisions", "describe", revision))["spec"]
        env = spec["containers"][0].get("env", [])
        current = int(next((e["value"] for e in env if e["name"] == "BUNNY_GEO_WEB_RUN_NUMBER"), "0"))
        if current > run_number:
            print(f"{service} already serves CI run {current}. Skipping older run {run_number}.")
            return
        if current == run_number:
            ready[service] = revision
    for service in previous:
        if service in ready:
            continue
        # With pinned traffic, latestReadyRevisionName can still point at the serving revision.
        revision = run("services", "update", service, f"--image={image}", "--no-traffic",
                       f"--update-env-vars=BUNNY_GEO_WEB_RUN_NUMBER={run_number}",
                       output="value(status.latestCreatedRevisionName)")
        status = json.loads(run("revisions", "describe", revision))["status"]
        healthy = any(c["type"] == "Ready" and c["status"] == "True" for c in status["conditions"])
        if status.get("imageDigest") != image or not healthy:
            raise RuntimeError(f"Revision {revision} is not ready with the tested image.")
        ready[service] = revision

    switching = []
    try:
        for service, revision in ready.items():
            current = serving(service)
            if current == revision:
                continue
            if current != previous[service]:
                raise RuntimeError(f"{service} traffic changed during deployment.")
            switching.append(service)
            route(service, revision)
    except Exception as error:
        rollback_errors = []
        for service in reversed(switching):
            try:
                if serving(service) == ready[service]:
                    route(service, previous[service])
            except Exception as rollback_error:
                rollback_errors.append(f"{service}: {rollback_error}")
        if rollback_errors:
            raise RuntimeError("Rollback needs attention: " + ", ".join(rollback_errors)) from error
        raise
    for service, revision in ready.items():
        print(f"- {service} is serving {revision} at 100%.")


if __name__ == "__main__":
    release(sys.argv[1], int(sys.argv[2]))
