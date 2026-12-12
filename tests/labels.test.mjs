// The apps take deck, mode, place type, game and rating names, and every question's words, from
// server/card-modes.mjs. This fails when an app's own source spells one of them out again.
import test from "node:test";
import assert from "node:assert/strict";
import {readdirSync, readFileSync} from "node:fs";
import path from "node:path";
import {decks, games, kinds, modeNames, questionWords, ratingButton, ratingChoices, ratingQuestion, ratings} from "../server/card-modes.mjs";

const root = new URL("../", import.meta.url).pathname;
const appSources = ["src", "mobile/android/app/src/main/java", "mobile/android/app/src/main/kotlin", "mobile/ios/App"];

function files(dir) {
  return readdirSync(path.join(root, dir), {withFileTypes:true}).flatMap(entry => {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) return files(relative);
    return /\.(tsx?|mjs|js|java|kt|swift)$/.test(entry.name) ? [relative] : [];
  });
}

// Every fixed text the table defines. Prompts that name the place are left out.
function sharedWords() {
  const words = new Set([ratingQuestion, ...ratings, ...Object.values(modeNames), ...decks.map(deck => deck.name)]);
  for (const kind of kinds) words.add(kind.one).add(kind.many);
  for (const game of games) words.add(game.name);
  for (const mode of Object.keys(modeNames)) for (const kind of ["country", "usState", "canadaProvince", "australiaState"])
    for (const trace of [false, true]) {
      const {prompt, instructions, placeholder} = questionWords({mode, kind, trace, name:"\u0000"});
      for (const text of [prompt, instructions, placeholder]) if (text && !text.includes("\u0000")) words.add(text);
    }
  return words;
}

test("no app spells out a label or question that the shared card table defines", () => {
  const words = sharedWords();
  const copies = [];
  for (const file of appSources.flatMap(files)) {
    const source = readFileSync(path.join(root, file), "utf8");
    // String literals and JSX text that hold exactly one of the shared words.
    for (const [, text] of source.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|>\s*([^<>{}\n]+?)\s*</g).map(m => [m[0], m[1] ?? m[2] ?? m[3]]))
      if (words.has(text)) copies.push(`${file}: "${text}"`);
  }
  assert.deepEqual(copies, []);
});

test("a right answer offers Hard, Good and Easy, a wrong or shown one Again, a close spelling Again, Hard and Good, and a self-graded one all four", () => {
  assert.deepEqual(ratingChoices({correct:true}).map(r => ratings[r - 1]), ["Hard", "Good", "Easy"]);
  assert.deepEqual(ratingChoices({correct:false}).map(r => ratings[r - 1]), ["Again"]);
  assert.deepEqual(ratingChoices({correct:false, revealed:true}).map(r => ratings[r - 1]), ["Again"]);
  assert.deepEqual(ratingChoices({correct:null}).map(r => ratings[r - 1]), ratings);
  assert.deepEqual(ratingChoices({}).map(r => ratings[r - 1]), ratings);
  assert.deepEqual(ratingChoices({correct:false, spellingHint:true}).map(r => ratings[r - 1]), ["Again", "Hard", "Good"]);
});

test("rating 1 reads Next as the only button and Missed among several", () => {
  const words = choices => choices.map(grade => ratingButton(grade, choices));
  assert.deepEqual(words([1]), ["Next"]);
  assert.deepEqual(words([1, 2, 3]), ["Missed", "Hard", "Good"]);
  assert.deepEqual(words([1, 2, 3, 4]), ["Missed", "Hard", "Good", "Easy"]);
  assert.deepEqual(words([2, 3, 4]), ["Hard", "Good", "Easy"]);
});
