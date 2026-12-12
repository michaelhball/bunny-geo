// Syncs the round of a one-round game, such as the deserts or US states game, between a phone
// and its account, by the rules of the countries game. A round is {round, [field]: place ids,
// previous}, where previous names the round a restart replaced, so the other side can tell a
// restart from a stale round. read gives the stored round and write stores one.
export function roundSync({read, write, field, known}) {
  const valid = entry => entry && typeof entry.round === "string" && entry.round && entry.round.length <= 64 &&
    (entry.previous === undefined || typeof entry.previous === "string") && Array.isArray(entry[field]) &&
    entry[field].every(id => known.has(id));
  // A round with places this catalog lacks stays where it is.
  function rounds(entries) {
    if (!Array.isArray(entries) || entries.length > 1) throw Error("Invalid game rounds.");
    return entries.filter(valid);
  }
  const union = (...lists) => [...new Set(lists.flat())];
  return {
    // A phone that links to an account adds its places to the account's round.
    mergeSolved(entries) {
      for (const entry of rounds(entries)) {
        const state = read();
        const ids = union(state[field], entry[field]);
        // Nothing new leaves the collection unchanged, so a sync that only reads saves nothing.
        if (ids.length > state[field].length) write({...state, [field]:ids});
      }
    },
    // The account takes a phone's round: places of the same round are combined, and a round the
    // phone started over from the account's round replaces it.
    mergeDevice(entries) {
      for (const entry of rounds(entries)) {
        const state = read();
        if (entry.round === state.round) {
          const ids = union(state[field], entry[field]);
          if (ids.length > state[field].length) write({...state, [field]:ids});
        } else if (entry.previous === state.round) {
          write({round:entry.round, [field]:union(entry[field])});
        }
      }
    },
    // The phone takes the account's round after its own has joined it. A round the phone started
    // over from the account's round stays until the account takes it.
    takeAccount(entries) {
      for (const entry of rounds(entries)) {
        const state = read();
        let next;
        if (entry.round === state.round) next = {round:entry.round, [field]:union(state[field], entry[field])};
        else if (state.previous !== entry.round) next = {round:entry.round, [field]:union(entry[field])};
        if (next && JSON.stringify(next) !== JSON.stringify(state)) write(next);
      }
    },
  };
}
