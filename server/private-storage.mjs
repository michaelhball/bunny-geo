import { closeSync, constants, fchmodSync, fstatSync, mkdirSync, openSync, readdirSync } from "node:fs";
import path from "node:path";

function restrictExisting(file, directory = false) {
  if (process.platform === "win32") return;
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
      throw Error(`Expected private ${directory ? "directory" : "file"} at ${file}`);
    const mode = directory ? 0o700 : 0o600;
    if ((stat.mode & 0o7777) !== mode) fchmodSync(fd, mode);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function prepareStorage(runtime, restrictRoot) {
  mkdirSync(runtime, { recursive: true, mode: 0o700 });
  if (restrictRoot) restrictExisting(runtime, true);
  const backups = path.join(runtime, "backups");
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  restrictExisting(backups, true);
  for (const suffix of ["", "-wal", "-shm", "-journal"])
    restrictExisting(path.join(runtime, "geography.sqlite" + suffix));

  const snapshot = /^(?:\d{4}-\d{2}-\d{2}-startup|\d+-before-(?:restore|schema-v\d+))\.sqlite$/;
  for (const entry of readdirSync(backups, { withFileTypes: true }))
    if (entry.isFile() && snapshot.test(entry.name)) restrictExisting(path.join(backups, entry.name));
}
