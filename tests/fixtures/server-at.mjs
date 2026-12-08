// The server's study code as an earlier commit had it, unpacked under .cache/server-at, so a
// test can open one collection with that code and with the current code. The unpacked code
// resolves its packages from this checkout's node_modules.
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, renameSync, rmSync} from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

/** The store and study routes of `commit`, a full commit ID, fetched first if need be. */
export async function serverAt(commit) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error("Give the commit as a full commit ID.");
  const dir = path.join(root, ".cache/server-at", commit);
  if (!existsSync(path.join(dir, "server/store.mjs"))) {
    const git = (...args) => execFileSync("git", args, {cwd:root, maxBuffer:1 << 30});
    try { git("cat-file", "-e", commit + "^{commit}"); }
    catch { git("fetch", "--depth=1", "origin", commit); }
    const partial = `${dir}.${process.pid}.partial`;
    rmSync(partial, {recursive:true, force:true});
    mkdirSync(partial, {recursive:true});
    execFileSync("tar", ["-x", "-C", partial], {input:git("archive", commit, "server", "data")});
    try { renameSync(partial, dir); }
    catch (error) {
      // Another test process unpacked the same commit first.
      rmSync(partial, {recursive:true, force:true});
      if (!existsSync(path.join(dir, "server/store.mjs"))) throw error;
    }
  }
  const load = file => import(pathToFileURL(path.join(dir, "server", file)).href);
  return {...await load("store.mjs"), ...await load("study-route.mjs")};
}
