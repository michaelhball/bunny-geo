import {readFileSync} from "node:fs";
import {createStore} from "./store.mjs";
import {cloudCollection} from "./firestore-state.mjs";

export function sampleCountries() {
  const ids = new Set(["argentina","australia","botswana","finland","iceland","italy","japan","portugal"]);
  const catalog = JSON.parse(readFileSync(new URL("../data/places.json", import.meta.url), "utf8"));
  return catalog.filter(place => ids.has(place.id));
}

export function signInTestCollections(documents, directory) {
  const seed = sampleCountries();
  const accounts = new Map();
  return {
    run(key, action) {
      if (!/^[a-f0-9]{64}$/.test(key)) throw Error("Invalid test account.");
      if (!accounts.has(key)) {
        if (documents) accounts.set(key, cloudCollection(documents, directory, key, seed));
        else {
          const store = createStore(":memory:", seed);
          accounts.set(key, {run:fn => fn(store), close:() => store.db.close()});
        }
      }
      return accounts.get(key).run(action);
    },
    async close() {
      await Promise.all([...accounts.values()].map(account => account.close()));
      accounts.clear();
    },
  };
}
