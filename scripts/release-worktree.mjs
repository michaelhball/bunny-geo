// Checks out an earlier release's commit in a temporary git worktree with its own
// dependencies installed, runs a build there, and removes the worktree afterwards.
import {execFileSync} from "node:child_process";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));

/** Runs build(folder) in a worktree of `commit`, a full commit ID, fetching it first if need be. */
export function withReleaseWorktree(commit, build) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) throw Error("Give the release as a full commit ID.");
  const git = (...args) => execFileSync("git", args, {cwd:root, stdio:"pipe"});
  try { git("cat-file", "-e", commit + "^{commit}"); }
  catch { git("fetch", "--depth=1", "origin", commit); }
  const work = mkdtempSync(path.join(tmpdir(), "bunny-geo-release-"));
  try {
    git("worktree", "add", "--detach", work, commit);
    execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"], {cwd:work, stdio:"pipe"});
    return build(work);
  } finally {
    git("worktree", "remove", "--force", work);
    rmSync(work, {recursive:true, force:true});
  }
}
