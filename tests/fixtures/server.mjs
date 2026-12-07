// Starts the website's server on a free loopback port with a new collection in a temporary
// folder. Given a test, it stops the server and removes the folder when the test ends;
// otherwise the caller calls stop().
import {spawn} from "node:child_process";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));

/** Returns the server's base URL, its data folder, the child process and stop(). */
export async function startServer(t, env = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-server-"));
  const child = spawn(process.execPath, ["server/index.mjs"], {
    cwd:root, env:{...process.env, PORT:"0", GEO_DATA_DIR:dir, ...env}, stdio:["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", chunk => stderr += chunk);
  const stop = async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise(resolve => child.once("exit", resolve));
    }
    rmSync(dir, {recursive:true, force:true});
  };
  t?.after(stop);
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
