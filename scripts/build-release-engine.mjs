// Builds the phone engine of an earlier release from its commit, for the upgrade tests:
// study.js, migrations.json and catalog.db exactly as that release shipped them, plus
// backup.json, a full web backup written by that release's server code after a few ratings.
// Usage: node scripts/build-release-engine.mjs <commit> <out>
import {execFileSync} from "node:child_process";
import {mkdirSync} from "node:fs";
import path from "node:path";
import {withReleaseWorktree} from "./release-worktree.mjs";

const [commit, outArg] = process.argv.slice(2);
if (!outArg) throw Error("Usage: build-release-engine.mjs <full commit> <out>");
const out = path.resolve(outArg);

// The old server code writes a backup the way that release's website did.
const writeBackup = `
import {readFileSync, writeFileSync} from "node:fs";
import {createStore} from "./server/store.mjs";
let now = Date.parse("2026-11-20T09:00:00Z");
const s = createStore(":memory:", JSON.parse(readFileSync("data/places.json", "utf8")), () => new Date(now));
s.setSettings({newPerDay:12});
for (const grade of [3, 4, 1, 3]) {
  const q = s.question();
  now += 3000; s.check(q.token, {reveal:true});
  now += 2000; s.review(q.token, grade);
}
writeFileSync(process.argv[1], JSON.stringify(s.exportData()));
`;

mkdirSync(out, {recursive:true});
withReleaseWorktree(commit, work => {
  execFileSync(process.execPath, ["scripts/build-android-study.mjs", out], {cwd:work, stdio:"pipe"});
  execFileSync(process.execPath, ["--input-type=module", "-e", writeBackup, path.join(out, "backup.json")], {cwd:work, stdio:"pipe"});
});
