import {placeSpellingHint} from "./place-names.mjs";
import {randomUUID} from "node:crypto";

// Each game region: its name, the catalog regions it plays, and the map frame the apps fit
// on opening it (west, south, east and north, in degrees).
export const regions = new Map([
  ["americas", ["Americas", ["North America", "South America"], [-169, -56, -12, 84]]],
  ["europe", ["Europe", ["Europe"], [-25, 34, 55, 72]]],
  ["africa", ["Africa", ["Africa"], [-26, -36, 64, 38]]],
  ["asia", ["Asia", ["Asia"], [25, -12, 146, 56]]],
  ["pacific", ["Pacific", ["Oceania"], [110, -49, 227, 29]]],
]);

// Each of these areas is already covered by separately playable constituent places.
const coveredByOtherTargets = new Set(["united-kingdom", "hispaniola"]);

export function continentGame(db, tx, places, checkAnswer) {
  const key = region => "continent-game/" + region;
  const get = db.prepare("SELECT value FROM meta WHERE key=?");
  const put = db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)");
  const read = region => {
    const row = get.get(key(region));
    return row ? JSON.parse(row.value) : {round:"first", solved:[]};
  };
  function roster(region) {
    const entry = regions.get(region);
    if (!entry) throw Error("Unknown game region.");
    return places().filter(p => !p.archived && entry[1].includes(p.region) &&
      ["Polygon", "MultiPolygon"].includes(p.geometry?.type) && !coveredByOtherTargets.has(p.id) &&
      (p.kind === "country" || p.kind === "territory"));
  }
  function progress(countries, state) {
    const found = new Set(state.solved);
    const solved = countries.filter(p => found.has(p.id)).map(({id,name}) => ({id,name}))
      .sort((a,b) => a.name.localeCompare(b.name,"en"));
    return {round:state.round, solved, total:countries.length, complete: countries.length > 0 && solved.length === countries.length};
  }
  // Keeps the rounds whose region, round and solved countries this catalog knows.
  function validRounds(entries) {
    if (!Array.isArray(entries) || entries.length > regions.size) throw Error("Invalid game rounds.");
    return entries.filter(entry => {
      if (!regions.has(entry?.region) || typeof entry.round !== "string" || !entry.round || entry.round.length > 64 ||
          (entry.previous !== undefined && typeof entry.previous !== "string") || !Array.isArray(entry.solved)) return false;
      const countries = new Set(roster(entry.region).map(p => p.id));
      return entry.solved.every(id => countries.has(id));
    });
  }
  function change(region, input, restart) {
    return tx(() => {
      const countries = roster(region);
      const state = read(region);
      if (input?.round !== state.round) throw Error("This round has changed. Reload the game.");
      if (restart) {
        // A phone keeps the round its account last confirmed until the account takes the restart.
        const next = {round:randomUUID(), solved:[], previous:state.previous ?? state.round};
        put.run(key(region), JSON.stringify(next));
        return progress(countries,next);
      }
      const country = countries.find(p => p.id === input.countryId);
      if (!country) throw Error("Select a country in this region.");
      const correct = checkAnswer(country,"identify",{text:input.text}).correct;
      if (correct && !state.solved.includes(country.id)) {
        state.solved.push(country.id);
        put.run(key(region),JSON.stringify(state));
      }
      const spellingHint = !correct && placeSpellingHint(input.text, country,
        () => places().filter(p => p.kind === "country" || p.kind === "territory"));
      return {...progress(countries,state), correct, spellingHint};
    });
  }
  return {
    regions: () => [...regions].map(([id,[name,,bounds]]) => ({id,name,bounds,total:roster(id).length})),
    open(region) {
      const countries = roster(region);
      return {...progress(countries,read(region)), countries:countries.map(({id,geometry,center}) => ({id,geometry,center}))};
    },
    remaining(region) {
      const countries = roster(region);
      const state = read(region);
      const found = new Set(state.solved);
      const remaining = countries.filter(p => !found.has(p.id)).map(({id,name}) => ({id,name}))
        .sort((a,b) => a.name.localeCompare(b.name,"en"));
      return {...progress(countries,state), remaining};
    },
    answer: (region,input) => change(region,input,false),
    restart: (region,input) => change(region,input,true),
    backup: () => [...regions.keys()].filter(region => get.get(key(region))).map(region => ({region,...read(region)})),
    mergeSolved(entries) {
      if (!Array.isArray(entries) || entries.length > regions.size) throw Error("Invalid device game rounds.");
      for (const entry of entries) {
        const countries = new Set(roster(entry.region).map(p => p.id));
        if (!Array.isArray(entry.solved) || entry.solved.some(id => !countries.has(id))) throw Error("Invalid solved country.");
        const state = read(entry.region);
        const solved = [...new Set([...state.solved,...entry.solved])];
        // Nothing new leaves the collection unchanged, so a sync that only reads saves nothing.
        if (solved.length === state.solved.length) continue;
        put.run(key(entry.region),JSON.stringify({...state, solved}));
      }
    },
    // A linked phone's rounds join the account's: solved countries of the same round are
    // combined, and a round the phone started over from the account's current round replaces it.
    mergeDevice(entries) {
      for (const entry of validRounds(entries)) {
        const state = read(entry.region);
        if (entry.round === state.round) {
          const solved = [...new Set([...state.solved, ...entry.solved])];
          if (solved.length > state.solved.length) put.run(key(entry.region), JSON.stringify({...state, solved}));
        } else if (entry.previous === state.round) {
          put.run(key(entry.region), JSON.stringify({round:entry.round, solved:[...new Set(entry.solved)]}));
        }
      }
    },
    // The phone takes the account's rounds after its own have joined them. A round the phone
    // started over from the account's round stays until the account takes it.
    takeAccount(entries) {
      for (const entry of validRounds(entries)) {
        const state = read(entry.region);
        let next;
        if (entry.round === state.round) next = {round:entry.round, solved:[...new Set([...state.solved, ...entry.solved])]};
        else if (state.previous !== entry.round) next = {round:entry.round, solved:[...new Set(entry.solved)]};
        if (next && JSON.stringify(next) !== JSON.stringify(state)) put.run(key(entry.region), JSON.stringify(next));
      }
    },
    restore(entries, placeIds) {
      if (!Array.isArray(entries)) throw Error("Invalid continent game backup.");
      const seen = new Set();
      db.prepare("DELETE FROM meta WHERE key LIKE 'continent-game/%'").run();
      for (const entry of entries) {
        if (!entry || !regions.has(entry.region) || seen.has(entry.region) ||
            typeof entry.round !== "string" || !entry.round || entry.round.length > 64 ||
            !Array.isArray(entry.solved) || entry.solved.some(id => !placeIds.has(id)) ||
            new Set(entry.solved).size !== entry.solved.length) throw Error("Invalid continent game backup.");
        seen.add(entry.region);
        put.run(key(entry.region),JSON.stringify({round:entry.round,solved:entry.solved}));
      }
    },
  };
}
