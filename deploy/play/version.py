"""Map a Git release tag to a monotonically increasing Play version code."""
import re
import sys

# The last untagged release was 0.0.21, version code 24.
LAST_UNTAGGED_CODE = 24
LAST_UNTAGGED_COMMIT = "f948c642f8462e508345d8a298bf7357d9b9c951"


def version_code(tag):
    match = re.fullmatch(r"v(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})", tag)
    if not match:
        raise ValueError("Use a release tag such as v0.0.22")
    major, minor, patch = map(int, match.groups())
    code = major * 1_000_000 + minor * 1_000 + patch + 3
    if not LAST_UNTAGGED_CODE < code <= 2_100_000_000:
        raise ValueError("Release version must follow 0.0.21 and fit the Play version code limit")
    return code


if __name__ == "__main__":
    print(version_code(sys.argv[1]))
