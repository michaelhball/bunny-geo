// Builds the Android app of an earlier release from its commit, as the offlineTest variant
// (debuggable and signed with this machine's debug key, so the current offlineTest build
// installs over it). Usage: node scripts/build-release-apk.mjs <commit> <out.apk>
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync} from "node:fs";
import path from "node:path";
import {withReleaseWorktree} from "./release-worktree.mjs";

const [commit, outArg] = process.argv.slice(2);
if (!outArg) throw Error("Usage: build-release-apk.mjs <full commit> <out.apk>");
const out = path.resolve(outArg);
mkdirSync(path.dirname(out), {recursive:true});
withReleaseWorktree(commit, work => {
  execFileSync(path.join(work, "mobile/android/gradlew"), ["--no-daemon", "-q", "-p", "mobile/android", ":app:assembleOfflineTest"],
    {cwd:work, stdio:["ignore", "ignore", "inherit"]});
  copyFileSync(path.join(work, "mobile/android/app/build/outputs/apk/offlineTest/app-offlineTest.apk"), out);
});
