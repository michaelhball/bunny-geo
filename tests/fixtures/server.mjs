// Starts the website's server on a free loopback port with a new collection in a temporary
// folder. Given a test, it stops the server and removes the folder when the test ends;
// otherwise the caller calls stop().
import {spawn} from "node:child_process";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Returns the server's base URL, its data folder, the child process and stop().
 * `env` adds to this process's environment, or replaces it when `ownEnv` is set. `args` go to
 * Node before the server script, such as `--import` of a fixture. `prepare(dir)` runs before
 * the server starts, for files the server reads at startup. With `stderr: "inherit"` the
 * server's errors print to this process's stderr.
 */
export async function startServer(t, env = {}, {args = [], ownEnv = false, prepare, stderr: errors = "pipe"} = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-server-"));
  let child;
  const stop = async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once("exit", resolve));
      child.kill("SIGTERM");
      await exited;
    }
    rmSync(dir, {recursive:true, force:true});
  };
  t?.after(stop);
  await prepare?.(dir);
  child = spawn(process.execPath, [...args, "server/index.mjs"], {
    cwd:root, env:{...(!ownEnv && process.env), PORT:"0", GEO_DATA_DIR:dir, ...env}, stdio:["ignore", "pipe", errors],
  });
  let stderr = "";
  child.stderr?.on("data", chunk => stderr += chunk);
  const base = await new Promise((resolve, reject) => {
    let text = "";
    child.stdout.on("data", chunk => {
      text += chunk;
      const match = text.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    child.once("exit", code => reject(Error(`The server exited with code ${code}: ${stderr}`)));
  });
  return {base, dir, child, stop, stderr:() => stderr};
}
