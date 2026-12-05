import json
import os
import unittest
from unittest.mock import patch

import release


class CloudRunRelease(unittest.TestCase):
    def run_rollout(self, run_numbers):
        image = "europe-west1-docker.pkg.dev/test/bunny-geo/app@sha256:" + "a" * 64
        prepared = []
        traffic = {}

        def fake_run(resource, verb, name, *args, output="json"):
            if resource == "services" and verb == "describe":
                revision = traffic.get(name, name + "-old")
                return json.dumps({"status": {"traffic": [{"percent": 100, "revisionName": revision}]}})
            if resource == "revisions" and verb == "describe":
                if name.endswith("-old"):
                    number = run_numbers[name.removesuffix("-old")]
                    env = [{"name": "BUNNY_GEO_RELEASE_CODE", "value": "999"}]
                    if number is not None:
                        env.append({"name": "BUNNY_GEO_WEB_RUN_NUMBER", "value": str(number)})
                    return json.dumps({"spec": {"containers": [{"env": env}]}})
                return json.dumps({"status": {"imageDigest": image, "conditions": [{"type": "Ready", "status": "True"}]}})
            if (resource, verb) == ("services", "update"):
                self.assertIn("--update-env-vars=BUNNY_GEO_WEB_RUN_NUMBER=25", args)
                prepared.append(name)
                return name + "-new"
            if (resource, verb) == ("services", "update-traffic"):
                traffic[name] = args[0].removeprefix("--to-revisions=").removesuffix("=100")
                return ""
            self.fail((resource, verb, name, args))

        with patch.dict(os.environ, REGION="europe-west1", PROJECT_ID="test"), patch("release.run", fake_run):
            release.release(image, 25)
        return prepared, traffic

    def test_first_main_deployment_after_tag_then_retry(self):
        services = ["bunny-geo", "bunny-geo-web"]
        self.assertEqual(self.run_rollout(dict.fromkeys(services)),
                         (services, {s: s + "-new" for s in services}))
        self.assertEqual(self.run_rollout(dict.fromkeys(services, 25)), ([], {}))

    def test_older_run_cannot_roll_back_either_service(self):
        self.assertEqual(self.run_rollout({"bunny-geo": 24, "bunny-geo-web": 26}), ([], {}))
