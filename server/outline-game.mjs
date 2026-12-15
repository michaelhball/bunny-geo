// The country outlines game: one country's outline at a time, from the whole world or from one
// region of the countries game. The player names each outline. The round's ID fixes a random order,
// so opening the game stores nothing. A country whose answer the player shows moves to the end of
// the round, and the round ends once the player has named every country.
import {randomUUID} from "node:crypto";
import {hasCountryOutline} from "./catalog.mjs";
import {regions as continentRegions} from "./continent-game.mjs";
import {sha256Hex} from "./digest.mjs";
import {outlineShape} from "./outline-shape.mjs";
import {placeSpellingHint} from "./place-names.mjs";

// Each region's name and the catalog regions it plays. The whole world plays every country.
const regions = new Map([["world", ["Whole world", null]],
  ...[...continentRegions].map(([id, [name, catalogRegions]]) => [id, [name, catalogRegions]])]);

export function outlineGame(db, tx, places, checkAnswer) {
  const key = region => "outline-game/" + region;
  const get = db.prepare("SELECT value FROM meta WHERE key=?");
  const put = db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)");
  const read = region => {
    const row = get.get(key(region));
    return row ? JSON.parse(row.value) : {round:"first", named:[], later:[]};
  };
  function roster(region) {
    const entry = regions.get(region);
    if (!entry) throw Error("Unknown game region.");
    return places().filter(p => !p.archived && hasCountryOutline(p) && (!entry[1] || entry[1].includes(p.region)));
  }
  // The countries still to name, in the round's order: those not yet shown, then the shown ones
  // in the order the player showed them.
  function queue(region, countries, state) {
    const named = new Set(state.named), byId = new Map(countries.map(p => [p.id, p]));
    const later = state.later.filter(id => byId.has(id) && !named.has(id)), shown = new Set(later);
    const rank = new Map(countries.map(p => [p.id, sha256Hex(`${state.round}/${region}/${p.id}`)]));
    const fresh = countries.filter(p => !named.has(p.id) && !shown.has(p.id))
      .sort((a, b) => rank.get(a.id) < rank.get(b.id) ? -1 : 1);
    return [...fresh, ...later.map(id => byId.get(id))];
  }
  function progress(region, countries, state) {
    const named = countries.filter(p => state.named.includes(p.id)).length, next = queue(region, countries, state)[0];
    return {round:state.round, named, total:countries.length, complete:countries.length > 0 && !next,
      current:next ? {id:next.id, outline:outlineShape(next.geometry)} : null};
  }
  function answer(region, input) {
    return tx(() => {
      const countries = roster(region), state = read(region);
      const current = queue(region, countries, state)[0];
      if (input?.round !== state.round || !current || input.countryId !== current.id)
        throw Error("This round has changed. Reload the game.");
      if (input.reveal === true) {
        state.later = [...state.later.filter(id => id !== current.id), current.id];
        put.run(key(region), JSON.stringify(state));
        return {revealed:true, correct:false, answer:{id:current.id, name:current.name}, ...progress(region, countries, state)};
      }
      const {correct} = checkAnswer(current, "outline", {text:input.text});
      // A wrong answer leaves the round as it was, so the player can try the same outline again.
      if (!correct) return {correct, spellingHint:placeSpellingHint(input.text, current, places)};
      state.named.push(current.id);
      state.later = state.later.filter(id => id !== current.id);
      put.run(key(region), JSON.stringify(state));
      return {correct, answer:{id:current.id, name:current.name}, ...progress(region, countries, state)};
    });
  }
  function restart(region, input) {
    return tx(() => {
      const countries = roster(region), state = read(region);
      if (input?.round !== state.round) throw Error("This round has changed. Reload the game.");
      const next = {round:randomUUID(), named:[], later:[]};
      put.run(key(region), JSON.stringify(next));
      return progress(region, countries, next);
    });
  }
  const valid = entry => entry && regions.has(entry.region) && typeof entry.round === "string" && entry.round &&
    entry.round.length <= 64 && ["named", "later"].every(field => Array.isArray(entry[field]) &&
      entry[field].every(id => typeof id === "string") && new Set(entry[field]).size === entry[field].length);
  return {
    regions: () => [...regions].map(([id, [name]]) => ({id, name, total:roster(id).length})),
    open: region => progress(region, roster(region), read(region)),
    answer,
    restart,
    backup: () => [...regions.keys()].filter(region => get.get(key(region))).map(region => ({region, ...read(region)})),
    restore(entries) {
      if (!Array.isArray(entries) || entries.length > regions.size || !entries.every(valid) ||
          new Set(entries.map(entry => entry.region)).size !== entries.length) throw Error("Invalid outline game backup.");
      db.prepare("DELETE FROM meta WHERE key LIKE 'outline-game/%'").run();
      for (const {region, round, named, later} of entries) put.run(key(region), JSON.stringify({round, named, later}));
    },
  };
}
