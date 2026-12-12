// The US states game: every state on one map. The player selects a state and types its name,
// as in the countries game. A round keeps the states named so far.
import {randomUUID} from "node:crypto";
import {matchesPlaceName} from "./answers.mjs";
import {placeSpellingHint} from "./place-names.mjs";
import usStates from "./us-states.json" with {type:"json"};

const states = usStates.filter(p => ["Polygon", "MultiPolygon"].includes(p.geometry?.type));
const stateIds = new Set(states.map(p => p.id));
// The map frame the game opens on, with Alaska and Hawaii: west, south, east and north, in degrees.
export const stateBounds = [-170, 18, -66, 72];
const key = "state-game";

export function stateGame(db, tx) {
  const get = db.prepare("SELECT value FROM meta WHERE key=?");
  const put = db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)");
  const read = () => {
    const row = get.get(key);
    return row ? JSON.parse(row.value) : {round:"first", solved:[]};
  };
  const named = ids => states.filter(p => ids.has(p.id)).map(({id, name}) => ({id, name}))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  const progress = state => ({round:state.round, solved:named(new Set(state.solved)), total:states.length,
    complete:state.solved.length === states.length});
  const valid = state => state && typeof state.round === "string" && state.round && state.round.length <= 64 &&
    Array.isArray(state.solved) && state.solved.every(id => stateIds.has(id)) && new Set(state.solved).size === state.solved.length;
  function change(input, restart) {
    return tx(() => {
      const state = read();
      if (input?.round !== state.round) throw Error("This round has changed. Reload the game.");
      if (restart) {
        const next = {round:randomUUID(), solved:[]};
        put.run(key, JSON.stringify(next));
        return progress(next);
      }
      const place = states.find(p => p.id === input.stateId);
      if (!place) throw Error("Select a state on the map.");
      if (typeof input.text !== "string" || !input.text.trim() || input.text.length > 160) throw Error("Type the state's name.");
      const correct = matchesPlaceName(place, input.text);
      if (correct && !state.solved.includes(place.id)) {
        state.solved.push(place.id);
        put.run(key, JSON.stringify(state));
      }
      const spellingHint = !correct && placeSpellingHint(input.text, place, () => states);
      return {...progress(state), correct, spellingHint};
    });
  }
  return {
    open: () => ({...progress(read()), bounds:stateBounds,
      states:states.map(({id, geometry, center}) => ({id, geometry, center}))}),
    remaining() {
      const state = read();
      const found = new Set(state.solved);
      return {...progress(state), remaining:named(new Set(states.filter(p => !found.has(p.id)).map(p => p.id)))};
    },
    answer: input => change(input, false),
    restart: input => change(input, true),
    // A backup holds the round as a list of one entry, or none before the first game.
    backup: () => get.get(key) ? [read()] : [],
    restore(rows) {
      if (!Array.isArray(rows) || rows.length > 1 || (rows.length && !valid(rows[0]))) throw Error("Invalid US states game backup.");
      db.prepare("DELETE FROM meta WHERE key=?").run(key);
      if (rows.length) put.run(key, JSON.stringify({round:rows[0].round, solved:rows[0].solved}));
    },
  };
}
