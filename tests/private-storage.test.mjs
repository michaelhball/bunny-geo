import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { prepareStorage } from "../server/private-storage.mjs";

test("startup tightens existing SQLite files and snapshots, preserving unrelated file modes", { skip: process.platform === "win32" }, t => {
  const dir = mkdtempSync(path.join(tmpdir(), "geo-private-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, "backups"));
  for (const folder of [dir, path.join(dir, "backups")]) chmodSync(folder, 0o755);
  const files = ["geography.sqlite", "geography.sqlite-wal", "geography.sqlite-shm",
    "backups/2026-11-29-startup.sqlite", "backups/123-before-restore.sqlite",
    "backups/123-before-schema-v9.sqlite"];
  const unrelated = "backups/notes.txt";
  for (const file of [...files, unrelated]) {
    writeFileSync(path.join(dir, file), "");
    chmodSync(path.join(dir, file), 0o644);
  }
  prepareStorage(dir, false);
  const mode = file => statSync(path.join(dir, file)).mode & 0o777;
  assert.equal(mode("."), 0o755);
  assert.equal(mode("backups"), 0o700);
  for (const file of files) assert.equal(mode(file), 0o600);
  assert.equal(mode(unrelated), 0o644);
  prepareStorage(dir, true);
  assert.equal(mode("."), 0o700);
});
