// A collection's study settings: their defaults and the checks a change must pass.
import {deckOf, decks, modes, selectableKinds} from "./card-modes.mjs";
import cities from "./cities.json" with {type:"json"};
import {validTimeZone} from "./study-day.mjs";
export const defaults = {
  lakeCutoffKm2: 0,
  lakeMinimumKm2: 0,
  cityCountry: "",
  cityCountries: [],
  activeDeck: "geography",
  newPerDay: 15,
  reviewsPerDay: 150,
  retention: 0.9,
  kinds: ["country"],
  regions: [],
  modes: ["locate", "identify"],
  burySiblings: true,
  // The IANA time zone of the device last used, where each study day starts at 4am. Empty
  // until a device reports one; the server's own zone applies until then.
  timeZone: "",
  // The parts of the introduction (server/onboarding.mjs) the player has seen, on any device.
  seen: [],
};
export function withCitySelection(input) {
  if (!Object.hasOwn(input, "cityCountries") && !Object.hasOwn(input, "cityCountry")) return input;
  const codes = Object.hasOwn(input, "cityCountries") ? input.cityCountries
    : input.cityCountry === "" ? [] : [input.cityCountry];
  if (!Array.isArray(codes) || codes.some(code => typeof code !== "string" || !Object.hasOwn(cities, code))) {
    throw Error("Choose supported city country codes.");
  }
  const cityCountries = [...new Set(codes)];
  return {...input, cityCountries, cityCountry:cityCountries[0] ?? ""};
}
export function validateSettings(s) {
  s = { lakeMinimumKm2:0, lakeCutoffKm2:0, cityCountry:"", cityCountries:[], activeDeck: "geography", reviewsPerDay: 200, timeZone:"", seen:[], ...withCitySelection(s) };
  if (!Array.isArray(s.seen) || s.seen.length > 50 || s.seen.some(key => typeof key !== "string" || !/^[a-z:-]{1,40}$/.test(key)))
    throw Error("Invalid introduction progress.");
  s = {...s, seen:[...new Set(s.seen)]};
  if (!validTimeZone(s.timeZone)) throw Error("Choose a known time zone.");
  if (!Number.isFinite(s.lakeCutoffKm2) || s.lakeCutoffKm2 < 0) throw Error("Lake cutoff must be a nonnegative area in km².");
  if (!Number.isFinite(s.lakeMinimumKm2) || s.lakeMinimumKm2 < 0 || s.lakeMinimumKm2 > s.lakeCutoffKm2) throw Error("Small lake minimum must be between zero and the inland lake cutoff.");
  if (!decks.some(deck => deck.id === s.activeDeck)) throw Error("Invalid deck.");
  if (!Number.isInteger(s.newPerDay) || s.newPerDay < 0 || s.newPerDay > 500)
    throw Error("New cards per day must be 0–500.");
  if (!Number.isInteger(s.reviewsPerDay) || s.reviewsPerDay < 0 || s.reviewsPerDay > 5000)
    throw Error("Reviews per day must be 0–5000.");
  if (!Number.isFinite(s.retention) || s.retention < 0.7 || s.retention > 0.97)
    throw Error("Retention must be 0.70–0.97.");
  if (
    !Array.isArray(s.kinds) ||
    !s.kinds.length ||
    s.kinds.some((k) => !selectableKinds.includes(k))
  )
    throw Error("Choose at least one valid place type.");
  if (
    !Array.isArray(s.modes) ||
    !s.modes.length ||
    s.modes.some((m) => !modes.includes(m))
  )
    throw Error("Choose at least one question direction.");
  if (
    !Array.isArray(s.regions) ||
    s.regions.some((x) => typeof x !== "string") ||
    typeof s.burySiblings !== "boolean"
  )
    throw Error("Invalid filters.");
  if (s.activeDeck !== "geography" && !s.modes.some(mode => deckOf(mode) === s.activeDeck)) {
    s = {...s, activeDeck:"geography"};
  }
  return Object.fromEntries(Object.keys(defaults).map((k) => [k, s[k]]));
}
