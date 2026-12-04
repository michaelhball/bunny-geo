"""Build the English (UK) What's new text for a Play release."""
import subprocess

from version import LAST_UNTAGGED_CODE, LAST_UNTAGGED_COMMIT

LIMIT = 500
ANDROID_INPUTS = (
    "mobile/android/app", "mobile/engine", "server", "data/places.json",
    "data/vocabulary.json", "data/approved-facts.json", "src/cityCountries.json",
    "public/data", "public/flags", "scripts/build-android-study.mjs",
    ":(exclude)mobile/android/app/src/test", ":(exclude)mobile/android/app/src/androidTest",
)


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def release_notes(tag, previous_code):
    ref = "refs/tags/" + tag
    if git("cat-file", "-t", ref) == "tag":
        body, signature = git("for-each-ref", "--format=%(contents)%00%(contents:signature)", ref).split("\0")
        message = body.rstrip().removesuffix(signature.rstrip()).strip()
        if message:
            if len(message) > LIMIT:
                raise ValueError("The tag annotation exceeds the 500-character Play release note limit")
            return message

    if previous_code == LAST_UNTAGGED_CODE:
        base = LAST_UNTAGGED_COMMIT
    else:
        major, remainder = divmod(previous_code - 3, 1_000_000)
        minor, patch = divmod(remainder, 1_000)
        base = f"refs/tags/v{major}.{minor}.{patch}"
    if subprocess.run(["git", "merge-base", "--is-ancestor", base, ref]).returncode != 0:
        raise ValueError("Cannot locate the published release in this tag's history. Supply notes in the tag annotation.")
    subjects = git("log", "--no-merges", "--format=%s", f"{base}..{ref}", "--", *ANDROID_INPUTS)
    if not subjects:
        return "Maintenance update for bunnygeo."
    lines = []
    for subject in dict.fromkeys(subjects.splitlines()):
        line = "• " + subject
        if len(line) > LIMIT:
            line = line[:LIMIT - 1].rstrip() + "…"
        if len("\n".join([*lines, line])) <= LIMIT:
            lines.append(line)
    return "\n".join(lines)
