import {readFileSync} from "node:fs";
import {createStore} from "./store.mjs";

export function sampleCountries() {
  const ids = new Set(["argentina","australia","botswana","finland","iceland","italy","japan","portugal"]);
  const catalog = JSON.parse(readFileSync(new URL("../data/places.json", import.meta.url), "utf8"));
  return catalog.filter(place => ids.has(place.id));
}

export function disposableCollections() {
  const seed = sampleCountries();
  const accounts = new Map();
  return {
    run(key, action) {
      if (!/^[a-f0-9]{64}$/.test(key)) throw Error("Invalid test account.");
      if (!accounts.has(key)) accounts.set(key, createStore(":memory:", seed));
      return action(accounts.get(key));
    },
    close() {
      for (const store of accounts.values()) store.db.close();
      accounts.clear();
    },
  };
}
