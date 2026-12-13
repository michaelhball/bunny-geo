// The deserts and mountain ranges games: every place of one kind in the catalog on one map, and a
// list of their names. The player picks a name and taps the place it belongs to. A round keeps the
// places placed so far.
import {randomUUID} from "node:crypto";
import {roundSync} from "./game-rounds.mjs";
import physicalPlaces from "./physical-places.json" with {type:"json"};

// Each game's kind of place, its key in the meta table, the map frame it opens on (west, south,
// east and north, in degrees), the field naming its places in a reply, the field naming the
// picked place in an answer, and the word for one of its places.
export const placeGames = {
  deserts:{kind:"desert", key:"desert-game", bounds:[-122, -38, 146, 52], list:"deserts", pick:"desertId", one:"desert"},
  // The frame reaches the Transantarctic Mountains in the south and the Brooks Range in the north.
  ranges:{kind:"range", key:"range-game", bounds:[-180, -88, 180, 72], list:"ranges", pick:"rangeId", one:"range"},
};

function placeGame(db, tx, {kind, key, bounds, list, pick, one}) {
  const places = physicalPlaces.filter(p => p.kind === kind);
  const ids = new Set(places.map(p => p.id));
  const get = db.prepare("SELECT value FROM meta WHERE key=?");
  const put = db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)");
  const read = () => {
    const row = get.get(key);
    return row ? JSON.parse(row.value) : {round:"first", placed:[]};
  };
  const progress = state => ({round:state.round, placed:state.placed, total:places.length,
    complete:state.placed.length === places.length});
  const valid = state => state && typeof state.round === "string" && state.round && state.round.length <= 64 &&
    Array.isArray(state.placed) && state.placed.every(id => ids.has(id)) && new Set(state.placed).size === state.placed.length;
  return {
    open: () => ({...progress(read()), bounds, [list]:places.map(({id, name, center, geometry}) => ({id, name, center, geometry}))}),
    // Places the picked place when the tap landed on it. placeIds lists every place under the
    // tap, because places overlap: the Libyan and Nubian deserts lie inside the Sahara, and the
    // Cordillera Blanca inside the Andes.
    answer(input) {
      return tx(() => {
        const state = read();
        if (input?.round !== state.round) throw Error("This round has changed. Reload the game.");
        const picked = input[pick], {placeIds} = input;
        if (!ids.has(picked)) throw Error(`Pick a ${one}'s name.`);
        if (!Array.isArray(placeIds) || !placeIds.length || placeIds.length > 30 || placeIds.some(id => !ids.has(id)))
          throw Error(`Tap a ${one} on the map.`);
        const correct = placeIds.includes(picked);
        if (correct && !state.placed.includes(picked)) {
          state.placed.push(picked);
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
    ...roundSync({read, write:state => put.run(key, JSON.stringify(state)), field:"placed", known:ids}),
    restore(rows) {
      if (!Array.isArray(rows) || rows.length > 1 || (rows.length && !valid(rows[0]))) throw Error(`Invalid ${one}s game backup.`);
      db.prepare("DELETE FROM meta WHERE key=?").run(key);
      if (rows.length) put.run(key, JSON.stringify({round:rows[0].round, placed:rows[0].placed}));
    },
  };
}

export const desertGame = (db, tx) => placeGame(db, tx, placeGames.deserts);
export const rangeGame = (db, tx) => placeGame(db, tx, placeGames.ranges);
