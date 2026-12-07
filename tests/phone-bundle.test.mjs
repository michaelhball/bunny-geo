import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {migrations} from "../server/migrations.mjs";

const root = new URL("../", import.meta.url);
const facts = Object.values(JSON.parse(readFileSync(new URL("data/approved-facts.json", root), "utf8"))).map(f => f.text);
// The minifier writes non-ASCII letters and quotes as escapes. Undo them before searching.
const readable = text => text
  .replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (_, a, b, c) => String.fromCodePoint(parseInt(a ?? b ?? c, 16)))
  .replace(/\\(["'`\\])/g, "$1");
const factsIn = text => facts.filter(fact => readable(text).includes(fact.slice(0, 60)));

test("fact search finds a fact written with escapes and in the server migrations", () => {
  const fact = facts.find(f => /[^\x00-\x7f]/.test(f.slice(0, 60)));
  const escaped = JSON.stringify(fact).replace(/[^\x00-\x7f]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  assert.deepEqual(factsIn(escaped), [fact]);
  assert.ok(factsIn(migrations.join("\n")).length > 0);
});

test("phone builds carry no place facts or fact code and keep every schema step", () => {
  const out = mkdtempSync(path.join(tmpdir(), "bunny-geo-phone-"));
  try {
    execFileSync(process.execPath, ["scripts/build-android-study.mjs", out], {cwd: root, stdio: "pipe"});
    const steps = JSON.parse(readFileSync(path.join(out, "migrations.json"), "utf8"));
    assert.equal(steps.length, migrations.length);
    const db = new DatabaseSync(path.join(out, "catalog.db"), {readOnly: true});
    const stored = db.prepare("SELECT group_concat(text, char(10)) AS text FROM (SELECT key || value AS text FROM meta UNION ALL SELECT data FROM places)").get().text;
    db.close();
    for (const [file, text] of [["study.js", readFileSync(path.join(out, "study.js"), "utf8")],
      ["migrations.json", steps.flat().join("\n")], ["catalog.db", stored]]) {
      assert.deepEqual(factsIn(text), [], file);
      // "facts" alone names the capital and flag answer data, which phones need.
      assert.doesNotMatch(text, /placeFact|factReview|fact-review|fact review|place facts?|approved-facts|fact-candidates|LegacyFact|vaquita/i, file);
    }
  } finally { rmSync(out, {recursive: true, force: true}); }
});
