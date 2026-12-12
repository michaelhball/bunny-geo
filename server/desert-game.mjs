// The deserts game: every desert in the catalog on one map, and a list of their names. The player
// picks a name and taps the desert it belongs to. A round keeps the deserts placed so far.
import {randomUUID} from "node:crypto";
import {roundSync} from "./game-rounds.mjs";
import physicalPlaces from "./physical-places.json" with {type:"json"};

const deserts = physicalPlaces.filter(p => p.kind === "desert");
const desertIds = new Set(deserts.map(p => p.id));
// The map frame the game opens on: west, south, east and north, in degrees.
export const desertBounds = [-122, -38, 146, 52];
const key = "desert-game";

export function desertGame(db, tx) {
  const get = db.prepare("SELECT value FROM meta WHERE key=?");
  const put = db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)");
  const read = () => {
    const row = get.get(key);
    return row ? JSON.parse(row.value) : {round:"first", placed:[]};
  };
  const progress = state => ({round:state.round, placed:state.placed, total:deserts.length,
    complete:state.placed.length === deserts.length});
  const valid = state => state && typeof state.round === "string" && state.round && state.round.length <= 64 &&
    Array.isArray(state.placed) && state.placed.every(id => desertIds.has(id)) && new Set(state.placed).size === state.placed.length;
  return {
    open: () => ({...progress(read()), bounds:desertBounds,
      deserts:deserts.map(({id, name, center, geometry}) => ({id, name, center, geometry}))}),
    // Places the named desert when the tap landed on it. placeIds lists every desert under the
    // tap, because deserts overlap: the Libyan and Nubian deserts lie inside the Sahara.
    answer(input) {
      return tx(() => {
        const state = read();
        if (input?.round !== state.round) throw Error("This round has changed. Reload the game.");
        const {desertId, placeIds} = input;
        if (!desertIds.has(desertId)) throw Error("Pick a desert's name.");
        if (!Array.isArray(placeIds) || !placeIds.length || placeIds.length > 30 || placeIds.some(id => !desertIds.has(id)))
          throw Error("Tap a desert on the map.");
        const correct = placeIds.includes(desertId);
        if (correct && !state.placed.includes(desertId)) {
          state.placed.push(desertId);
          put.run(key, JSON.stringify(state));
        }
        return {...progress(state), correct};
      });
    },
    restart(input) {
      return tx(() => {
        const state = read();
        if (input?.round !== state.round) throw Error("This round has changed. Reload the game.");
        // A phone keeps the round its account last confirmed until the account takes the restart.
        const next = {round:randomUUID(), placed:[], previous:state.previous ?? state.round};
        put.run(key, JSON.stringify(next));
        return progress(next);
      });
    },
    // A backup holds the round as a list of one entry, or none before the first game.
    backup: () => get.get(key) ? [read()] : [],
    ...roundSync({read, write:state => put.run(key, JSON.stringify(state)), field:"placed", known:desertIds}),
    restore(rows) {
      if (!Array.isArray(rows) || rows.length > 1 || (rows.length && !valid(rows[0]))) throw Error("Invalid deserts game backup.");
      db.prepare("DELETE FROM meta WHERE key=?").run(key);
      if (rows.length) put.run(key, JSON.stringify({round:rows[0].round, placed:rows[0].placed}));
    },
  };
}
