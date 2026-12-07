import { isDeepStrictEqual } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createEmptyCard, fsrs } from "ts-fsrs";
import {deviceProfileKey, deviceEvent} from "./device-reviews.mjs";
import {errorReply} from "./errors.mjs";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { migrate, schemaVersion, repairs } from "./migrations.mjs";
import { createStudyLog, validateStudyLog } from "./study-log.mjs";
import { analytics } from "./analytics.mjs";
import {offlineEvent, offlineTargetHash} from "./offline-answer.mjs";
import { studyDay, nextStudyDay, scheduleStudyDay } from "./study-day.mjs";

import { normalizePlaceName as normalize, normalizeTerm, placeSpellingHint } from "./place-names.mjs";
import { continentGame } from "./continent-game.mjs";
import { factReview } from "./fact-review.mjs";
import cityRegions from "./city-regions.json" with {type:"json"};
import cities from "./cities.json" with {type:"json"};
import {areaKm2} from "./lake-area.mjs";
import lakeLocations from "./lake-locations.json" with {type:"json"};
import lakePlaces from "./lake-places.json" with {type:"json"};
import canadaProvinces from "./canada-provinces.json" with {type:"json"};
import australiaStates from "./australia-states.json" with {type:"json"};
import usStates from "./us-states.json" with {type:"json"};
import physicalPlaces from "./physical-places.json" with {type:"json"};
import facts from "./geography-facts.json" with { type: "json" };
import {populationPlaces, populationFeedback, checkPopulation, validatePopulation} from "./population.mjs";
import vocabulary from "../data/vocabulary.json" with {type:"json"};

const subdivisionPacks = {usState:usStates, canadaProvince:canadaProvinces, australiaState:australiaStates};
const subdivisionBounds = {
  usState:[-125,24,-66,50], alaska:[-190,50,-129,72], hawaii:[-161.5,18.5,-154.3,22.8],
  canadaProvince:[-141,41,-52,84], australiaState:[111,-45,155,-9],
};
const vocabularyModes = ["term", "define"];
const vocabularyId = term => "vocab-" + term.replaceAll(" ", "-");
const vocabularyExamples = new Map(vocabulary.map(({term, example}) => [term, example]));
function vocabularyExample(place, hideTerm = false) {
  if (place.kind !== "vocabulary" || place.id !== vocabularyId(place.name)) return undefined;
  return vocabularyExamples.get(place.name)?.replace("{term}", hideTerm ? "____" : place.name);
}
const vocabularyPlaces = vocabulary.map(({term, definition, group, aliases = []}) => ({
  id: vocabularyId(term), kind: "vocabulary", name: term, info: definition,
  region: group, aliases, tags: [], source: "bunnygeo vocabulary", geometry: null, center: null,
  approximate: false, small: false, archived: false,
}));
const optionalModes = { capital: "capital", fromCapital: "capital", flag: "flag", fromFlag: "flag" };
export const modes = ["locate", "identify", ...Object.keys(optionalModes), ...vocabularyModes, "population", "outline"];
// Place types a study selection can include.
export const selectableKinds = ["country", "territory", "water", "region", "river", "range", "desert", "lake", "smallLake", ...Object.keys(subdivisionPacks)];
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
};
const parse = JSON.parse,
  encode = JSON.stringify;
// Turf uses an inclusive bounding box to skip distant polygons before testing their rings.
function withPinBounds(geometry) {
  if (geometry.bbox) return geometry;
  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (const [x,y] of ring) {
        bbox[0] = Math.min(bbox[0], x);
        bbox[1] = Math.min(bbox[1], y);
        bbox[2] = Math.max(bbox[2], x);
        bbox[3] = Math.max(bbox[3], y);
      }
    }
  }
  return {...geometry, bbox};
}
const hydrate = (c) => ({
  ...c,
  due: new Date(c.due),
  ...(c.last_review ? { last_review: new Date(c.last_review) } : {}),
});
export function validateGeometry(g) {
  if (!g || !["Point", "Polygon", "MultiPolygon","MultiLineString"].includes(g.type))
    throw Error("Geometry must be GeoJSON Point, Polygon, or MultiPolygon.");
  const pos = (p) =>
    Array.isArray(p) &&
    p.length === 2 &&
    p.every(Number.isFinite) &&
    Math.abs(p[0]) <= 180 &&
    Math.abs(p[1]) <= 90;
  if (g.type === "MultiLineString") {
    if (!Array.isArray(g.coordinates) || !g.coordinates.length || !g.coordinates.every(line => Array.isArray(line) && line.length >= 2 && line.every(pos))) throw Error("Invalid river path.");
    return g;
  }
  const ring = (r) =>
    Array.isArray(r) &&
    r.length >= 4 &&
    r.every(pos) &&
    encode(r[0]) === encode(r.at(-1));
  const poly = (p) => Array.isArray(p) && p.length > 0 && p.every(ring);
  if (
    !(g.type === "Point"
      ? pos(g.coordinates)
      : g.type === "Polygon"
        ? poly(g.coordinates)
        : Array.isArray(g.coordinates) &&
          g.coordinates.length > 0 &&
          g.coordinates.every(poly))
  )
    throw Error("Invalid coordinates or unclosed polygon ring.");
  return g;
}
function withCitySelection(input) {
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
  s = { lakeMinimumKm2:0, lakeCutoffKm2:0, cityCountry:"", cityCountries:[], activeDeck: "geography", reviewsPerDay: 200, ...withCitySelection(s) };
  if (!Number.isFinite(s.lakeCutoffKm2) || s.lakeCutoffKm2 < 0) throw Error("Lake cutoff must be a nonnegative area in km².");
  if (!Number.isFinite(s.lakeMinimumKm2) || s.lakeMinimumKm2 < 0 || s.lakeMinimumKm2 > s.lakeCutoffKm2) throw Error("Small lake minimum must be between zero and the inland lake cutoff.");
  if (!["geography","flags","capitals","vocabulary","populations","outlines"].includes(s.activeDeck)) throw Error("Invalid deck.");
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
  if (s.activeDeck !== "geography" && !s.modes.some(mode => cardDeck(mode) === s.activeDeck)) {
    s = {...s, activeDeck:"geography"};
  }
  return Object.fromEntries(Object.keys(defaults).map((k) => [k, s[k]]));
}
const distance = (a, b) => {
  const r = Math.PI / 180;
  return (
    6371 *
    2 *
    Math.asin(
      Math.min(
        1,
        Math.sqrt(
          Math.sin(((a[1] - b[1]) * r) / 2) ** 2 +
            Math.cos(a[1] * r) *
              Math.cos(b[1] * r) *
              Math.sin(((a[0] - b[0]) * r) / 2) ** 2,
        ),
      ),
    )
  );
};
const isFlag = mode => mode === "flag" || mode === "fromFlag";
// Alaska and Hawaii already have cards in the original territory collection.
function subdivisionKind(p) {
  if (p.kind === "territory" && (p.id === "alaska" || p.id === "hawaii")) return "usState";
  return Object.hasOwn(subdivisionPacks, p.kind) ? p.kind : null;
}
function defaultCardModes(kind) {
  if (kind === "population") return ["population"];
  return kind === "vocabulary" ? vocabularyModes : ["locate", "identify"];
}
const textOnly = kind => kind === "vocabulary" || kind === "population";
function hasCountryOutline(place) {
  return place.kind === "country" && ["Polygon", "MultiPolygon"].includes(place.geometry?.type);
}
function cardDeck(mode) {
  if (mode === "outline") return "outlines";
  if (mode === "population") return "populations";
  if (vocabularyModes.includes(mode)) return "vocabulary";
  if (mode === "capital" || mode === "fromCapital") return "capitals";
  return isFlag(mode) ? "flags" : "geography";
}
function flagChoices(id, token) {
  const rank = key => createHash("sha256").update(token + key).digest("hex");
  const candidates = Object.keys(facts).filter(key => key !== id && facts[key].flag && facts[key].flag !== facts[id].flag);
  const others = candidates.sort((a,b) => rank(a).localeCompare(rank(b))).slice(0,3);
  return [...others,id].sort((a,b) => rank("order"+a).localeCompare(rank("order"+b)))
    .map(key => ({ id: key, flag: facts[key].flag }));
}
function lakeName(value) {
  const name = value.trim().replace(/^the\s+/i, "");
  return normalize(name.replace(/^lake\s+|\s+lake$/gi, ""));
}

function matchesPlaceName(place, text) {
  const normalizeName = place.kind === "vocabulary" ? normalizeTerm : normalize;
  const guess = normalizeName(text);
  const lake = place.kind === "lake" && lakeName(text);
  return [place.name, ...place.aliases].some(name =>
    normalizeName(name) === guess || (lake && lakeName(name) === lake));
}

// Kilometres from a point to the nearest point on a ring's edges. Edges are measured on a
// flat map centred on the point, which is accurate for the few kilometres that matter here.
function distanceToRing(point, ring) {
  const km = 6371 * Math.PI / 180, across = Math.cos(point[1] * Math.PI / 180);
  const flat = ([lon, lat]) => [((lon - point[0] + 540) % 360 - 180) * across * km, (lat - point[1]) * km];
  let nearest = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = flat(ring[i - 1]), [bx, by] = flat(ring[i]);
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return nearest;
}

export function checkAnswer(p, mode, answer) {
  if (answer?.reveal)
    return {
      correct: false,
      revealed: true,
      message: "Answer revealed. Use Again if you did not recall it.",
    };
  if (mode === "population") return checkPopulation(p, answer);
  if (mode !== "locate") {
    if (typeof answer?.text !== "string" || !answer.text.trim())
      throw Error("Enter a name, or reveal the answer.");
    const fact = facts[p.id];
    const cityList = value => value.split(",").map(normalize).sort().join(",");
    const correct = mode === "define" ? answer.text === p.info : mode === "capital" ? cityList(fact.capital) === cityList(answer.text)
      : mode === "flag" ? answer.text === p.id
      : matchesPlaceName(p, answer.text);
    return {
      correct,
      message: correct
        ? "That’s right."
        : "Compare your answer below. You can still rate your recall if it was a spelling variation.",
    };
  }
  if (p.geometry.type === "MultiLineString") {
    validateGeometry({type:"MultiLineString", coordinates:[answer?.path]});
    return {correct:null, message:"Compare your trace with the river and rate your recall."};
  }
  const point = answer?.point;
  if (
    !Array.isArray(point) ||
    point.length !== 2 ||
    point.some((x) => !Number.isFinite(x)) ||
    Math.abs(point[0]) > 180 ||
    Math.abs(point[1]) > 90
  )
    throw Error("Select a location on the map.");
  if (p.kind === "city" && p.geometry.type === "Point") {
    const km = distance(point, p.geometry.coordinates);
    return { correct:km <= 25, message:`Your pin was ${Math.round(km)} km from the city center (25 km tolerance).` };
  }
  if (p.approximate || p.geometry.type === "Point")
    return {
      correct: null,
      message:
        "This location has an approximate study marker. Compare your pin and rate your recall.",
    };
  let correct = booleanPointInPolygon(point, p.geometry);
  // Small places accept a pin within 3 km of any coast or boundary, as the study screen says.
  if (!correct && p.small) {
    const polys =
      p.geometry.type === "MultiPolygon"
        ? p.geometry.coordinates
        : [p.geometry.coordinates];
    correct = polys.some((poly) => poly.some((ring) => distanceToRing(point, ring) <= 3));
  }
  return {
    correct,
    message: correct
      ? "That’s the right place."
      : "Your pin is outside the mapped area. Take a look at the highlighted answer.",
  };
}
export function createStore(filename, seed = [], clock = () => new Date()) {
  if (filename !== ":memory:")
    mkdirSync(path.dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;",
  );
  const oldVersion = db.prepare("PRAGMA user_version").get().user_version;
  if (
    filename !== ":memory:" &&
    oldVersion < schemaVersion &&
    db.prepare("SELECT 1 FROM sqlite_master WHERE name='places'").get()
  ) {
    const backups = path.join(path.dirname(filename), "backups");
    mkdirSync(backups, { recursive: true });
    db.prepare("VACUUM INTO ?").run(
      path.join(
        backups,
        `${Date.now()}-before-schema-v${schemaVersion}.sqlite`,
      ),
    );
  }
  try {
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }
  // Place facts belong to the website. The phone engine opens the same collection without them.
  const sections = {};
  const collection = openStudyCollection(db, seed, clock, {sections,
    repair:version => { for (const {step, sql} of repairs) if (step > version) db.exec(sql); }});
  const editorial = sections.factReview = factReview(db, collection.transaction, collection.placeStudyStatus);
  return {
    ...collection,
    editorial,
    check(token, answer, options) {
      const result = collection.check(token, answer, options);
      const fact = result.correct === true && editorial.current(result.place.id);
      return fact ? {...result, placeFact:fact} : result;
    },
  };
}

// Both runtimes open the same collection against their own SQLite connection.
// Each entry of sections adds its own part to backups and restores. A restore calls
// repair with the backup's schema version, to bring older data up to date.
export function openStudyCollection(db, seed, clock, {sections = {}, repair = () => {},
    timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone} = {}) {
  db.prepare("INSERT OR IGNORE INTO settings VALUES(1,?)").run(
    encode(defaults),
  );
  db.prepare("INSERT OR IGNORE INTO meta VALUES('study_shuffle_seed',?)").run(
    randomUUID(),
  );
  const shuffleSeed = db
    .prepare("SELECT value FROM meta WHERE key='study_shuffle_seed'")
    .get().value;
  let shuffleDay,
    shuffleRanks = new Map();
  function shuffleRank(id, day) {
    if (shuffleDay !== day) {
      shuffleDay = day;
      shuffleRanks.clear();
    }
    if (!shuffleRanks.has(id))
      shuffleRanks.set(
        id,
        createHash("sha256")
          .update(`${shuffleSeed}\0${day}\0${id}`)
          .digest("hex"),
      );
    return shuffleRanks.get(id);
  }
  // Settles one uploaded review inside a batch. A review the server can never accept
  // comes back "rejected" with the reason, so the phone can set it aside and send the
  // rest. An unexpected failure still fails the whole batch, which the phone retries.
  const settle = (key, apply) => {
    db.exec("SAVEPOINT uploaded_review");
    try {
      const receipt = apply();
      db.exec("RELEASE uploaded_review");
      return receipt;
    } catch (error) {
      db.exec("ROLLBACK TO uploaded_review");
      db.exec("RELEASE uploaded_review");
      if (errorReply(error).data.retry) throw error;
      return {...key, status:"rejected", error:error.message};
    }
  };
  const tx = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      db.exec("COMMIT");
      return r;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  const settings = () =>
    ({ ...defaults, reviewsPerDay:200, kinds:["country","territory","water","region"], ...parse(db.prepare("SELECT data FROM settings WHERE id=1").get().data) });
  const scheduler = () =>
    fsrs({
      request_retention: settings().retention,
      enable_fuzz: false,
      enable_short_term: true,
      learning_steps: ["1m", "10m"],
      relearning_steps: ["10m"],
    });
  let placeCache, catalogCache;
  const pinAreas = new WeakMap();
  const places = () =>
    (placeCache ??= db
      .prepare("SELECT * FROM places")
      .all()
      .map(row => {
        const place = parse(row.data);
        const geometry = place.geometry;
        if (geometry?.type === "Polygon" || geometry?.type === "MultiPolygon")
          pinAreas.set(geometry, withPinBounds(geometry));
        return { ...place, archived: !!row.archived };
      }));
  function selectedKind(p, s) {
    if (p.archived) return null;
    if (p.kind === "population") return s.activeDeck === "populations" ? p.kind : null;
    if (p.kind === "vocabulary") return s.activeDeck === "vocabulary" ? p.kind : null;
    if (s.regions.length && !s.regions.includes(p.region)) return null;
    if (s.activeDeck === "outlines") return hasCountryOutline(p) ? p.kind : null;
    if (s.activeDeck === "flags" || s.activeDeck === "capitals") return p.kind;
    if (p.kind === "city") return s.cityCountries.includes(p.countryCode) ? p.kind : null;
    if (p.kind === "territory" && s.kinds.includes(subdivisionKind(p))) return subdivisionKind(p);
    let kind = p.kind;
    if (kind === "lake") {
      const area = areaKm2(p.geometry);
      if (area < s.lakeMinimumKm2) return null;
      if (area < s.lakeCutoffKm2) kind = "smallLake";
    }
    return s.kinds.includes(kind) ? kind : null;
  }
  // Every mapped place, and whether the current settings study it.
  function placeStudyStatus() {
    const s = settings();
    const eligible = new Set(cards().filter(c => !c.suspended && s.modes.includes(c.mode) &&
      cardDeck(c.mode) === s.activeDeck).map(c => c.place_id));
    return places().filter(p => !p.archived && !textOnly(p.kind)).map(p => ({
      id:p.id, name:p.name, studying:eligible.has(p.id) && selectedKind(p,s) !== null,
    }));
  }
  const place = (id) => {
    const p = places().find((p) => p.id === id);
    if (!p) throw Error("Unknown place.");
    return p;
  };
  const cards = () =>
    db
      .prepare("SELECT * FROM cards")
      .all()
      .map((c) => ({
        ...c,
        memory: parse(c.memory),
        suspended: !!c.suspended,
      }));
  function putPlace(input, existing) {
    const p = {
      id: existing?.id ?? input.id ?? randomUUID(),
      name: "",
      info: "",
      kind: "territory",
      region: "World",
      aliases: [],
      tags: [],
      small: false,
      approximate: false,
      source: "Personal collection",
      ...existing,
      ...input,
    };
    if (
      typeof p.id !== "string" ||
      !/^[\w-]{1,100}$/.test(p.id) ||
      typeof p.name !== "string" ||
      !p.name.trim() ||
      p.name.length > 160
    )
      throw Error("A valid ID and name (1–160 characters) are required.");
    if (
      !["country", "territory", "water", "region","river","range","desert","lake","city",...Object.keys(subdivisionPacks),"vocabulary","population"].includes(p.kind) ||
      !Array.isArray(p.aliases) ||
      p.aliases.some((a) => typeof a !== "string") ||
      !Array.isArray(p.tags) ||
      p.tags.some((a) => typeof a !== "string") ||
      typeof p.info !== "string" ||
      typeof p.region !== "string" ||
      typeof p.source !== "string"
    )
      throw Error("Invalid place fields.");
    if (existing && existing.kind !== p.kind && (textOnly(existing.kind) || textOnly(p.kind))) throw Error("Cannot change the type of a text-only entry.");
    if (textOnly(p.kind)) {
      if (p.kind === "population") validatePopulation(p);
      if (p.kind === "vocabulary" && !p.info.trim()) throw Error("A vocabulary definition is required.");
      p.geometry = p.center = null;
      p.approximate = false;
    } else {
      validateGeometry(p.geometry);
      if (!p.center)
        p.center =
          p.geometry.type === "Point"
            ? p.geometry.coordinates
            : p.geometry.type === "Polygon"
              ? p.geometry.coordinates[0][0]
              : p.geometry.coordinates[0][0][0];
      validateGeometry({ type: "Point", coordinates: p.center });
      p.approximate = p.kind !== "city" && (!!p.approximate || p.geometry.type === "Point");
    }
    p.small = !!p.small;
    tx(() => {
      db.prepare(
        "INSERT INTO places VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,archived=excluded.archived",
      ).run(p.id, encode(p), p.archived ? 1 : 0);
      const placeModes = [...defaultCardModes(p.kind)];
      if (hasCountryOutline(p) && settings().modes.includes("outline")) placeModes.push("outline");
      for (const mode of placeModes) {
        const memory = createEmptyCard(clock());
        db.prepare(
          "INSERT OR IGNORE INTO cards(id,place_id,mode,memory,due,state) VALUES(?,?,?,?,?,0)",
        ).run(`${p.id}:${mode}`, p.id, mode, encode(memory), +memory.due);
      }
      if (existing)
        db.prepare("UPDATE cards SET version=version+1 WHERE place_id=?").run(
          p.id,
        );
    });
    placeCache = catalogCache = undefined;
    return { ...p, archived: !!p.archived };
  }
  if (!db.prepare("SELECT value FROM meta WHERE key='seeded'").get()) {
    for (const p of seed)
      if (!db.prepare("SELECT id FROM places WHERE id=?").get(p.id))
        putPlace(p);
    db.prepare("INSERT INTO meta VALUES('seeded','1')").run();
  }
  function addOptionalCards(enabled) {
    catalogCache = undefined;
    const insert = db.prepare("INSERT OR IGNORE INTO cards(id,place_id,mode,memory,due,state) VALUES(?,?,?,?,?,0)");
    for (const mode of enabled.filter(m => m === "outline" || Object.hasOwn(optionalModes, m))) {
      for (const p of places()) {
        if (mode === "outline" ? !hasCountryOutline(p) : !facts[p.id]?.[optionalModes[mode]]) continue;
        const memory = createEmptyCard(clock());
        insert.run(p.id + ":" + mode, p.id, mode, encode(memory), +memory.due);
      }
    }
  }
  function definitionChoices(p, token) {
    const entries = places().filter(term => term.kind === "vocabulary" && !term.archived && term.info !== p.info);
    function shuffle(values) {
      for (let i = values.length - 1; i > 0; i--) {
        const j = createHash("sha256").update(token + ":" + i).digest().readUInt32LE(0) % (i + 1);
        [values[i], values[j]] = [values[j], values[i]];
      }
      return values;
    }
    const sameGroup = entries.filter(term => term.region === p.region);
    const others = entries.filter(term => term.region !== p.region);
    const alternatives = new Set([...shuffle(sameGroup), ...shuffle(others)].map(term => term.info));
    return shuffle([p.info, ...[...alternatives].slice(0,3)]);
  }
  // Only catalog fields cross the account boundary. An account's card state,
  // settings, attempts, game rounds and editorial notes stay in its own store.
  function studyCatalog() {
    if (!catalogCache) {
      const entries = db.prepare("SELECT id,data,archived FROM places ORDER BY id").all();
      const templates = db.prepare("SELECT id,place_id,mode FROM cards ORDER BY id").all();
      const revision = createHash("sha256").update(encode([entries, templates])).digest("hex");
      catalogCache = {entries, templates, revision};
    }
    return catalogCache;
  }
  function applyStudyCatalog({entries, templates, revision}) {
    if (db.prepare("SELECT value FROM meta WHERE key='shared_catalog'").get()?.value === revision) return;
    tx(() => {
      const setPlace = db.prepare(
        "INSERT INTO places VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,archived=excluded.archived " +
        "WHERE places.data<>excluded.data OR places.archived<>excluded.archived"
      );
      for (const entry of entries) setPlace.run(entry.id, entry.data, entry.archived);
      const add = db.prepare("INSERT OR IGNORE INTO cards(id,place_id,mode,memory,due,state) VALUES(?,?,?,?,?,0)");
      const memory = createEmptyCard(clock());
      const initialMemory = encode(memory);
      for (const card of templates) add.run(card.id, card.place_id, card.mode, initialMemory, +memory.due);
      db.prepare("INSERT OR REPLACE INTO meta VALUES('shared_catalog',?)").run(revision);
    });
    placeCache = catalogCache = undefined;
  }
  const getCard = (id) => {
    const c = db.prepare("SELECT * FROM cards WHERE id=?").get(id);
    if (!c) throw Error("Unknown card.");
    return { ...c, memory: parse(c.memory), suspended: !!c.suspended };
  };
  const saveCard = (c) =>
    db
      .prepare(
        "UPDATE cards SET memory=?,due=?,state=?,reps=?,suspended=?,version=? WHERE id=?",
      )
      .run(
        encode(c.memory),
        +new Date(c.memory.due),
        c.memory.state,
        c.memory.reps,
        c.suspended ? 1 : 0,
        c.version,
        c.id,
      );
  function queueInputs(now) {
    const s = settings(),
      day = studyDay(now),
      end = nextStudyDay(now);
    const activity = db
        .prepare(
          "SELECT r.card_id,r.place_id,r.is_new,c.mode,json_extract(r.before_card,'$.state') AS previous_state, x.review_id AS conflict FROM reviews r LEFT JOIN offline_review_conflicts x ON r.id=x.review_id LEFT JOIN cards c ON c.id=r.card_id WHERE r.day=? AND r.undone=0 ORDER BY r.at,r.rowid",
        )
        .all(day).filter(r => cardDeck(r.card_id.split(":").at(-1)) === s.activeDeck);
    const kinds = new Map(places().map(p => [p.id, selectedKind(p, s)]));
    const modes = s.modes.filter(mode => cardDeck(mode) === s.activeDeck);
    const candidates = modes.length ? db.prepare(`SELECT id,place_id,mode,due,state FROM cards
      WHERE suspended=0 AND mode IN (${modes.map(() => "?").join(",")})`).all(...modes)
      .filter(c => kinds.get(c.place_id)) : [];
    return {s, day, end, activity, kinds, candidates};
  }
  function queue(shuffle = "", finishing = [], {now = clock(), mapOnly = false, candidate, heldCandidates, inputs = queueInputs(now)} = {}) {
    const {s, day, end, activity, kinds, candidates} = inputs;
    const today = activity.filter(row => !row.conflict);
    const skipped = new Set(finishing.map(card => card.id));
    for (const card of finishing) {
      if (cardDeck(card.mode) === s.activeDeck)
        today.push({place_id:card.place_id, card_id:card.id, mode:card.mode, is_new:card.state === 0, previous_state:card.state});
    }
    const seenPlaces = new Set(today.map((r) => r.place_id)),
      seenCards = new Set(today.map((r) => r.card_id));
    // Count long-term review cards once. New cards and short learning or
    // relearning steps do not use this allowance, including after a lapse.
    const reviewed = new Set(
      today.filter((r) => r.previous_state === 2).map((r) => r.card_id),
    ).size;
    const reviewRemaining = Math.max(0, s.reviewsPerDay - reviewed);
    const pool = candidates.filter(c =>
      !skipped.has(c.id) && (!mapOnly || ["identify","locate"].includes(c.mode))
    );
    const byKind = new Map();
    for (const card of pool) {
      const kind = kinds.get(card.place_id);
      if (!byKind.has(kind)) byKind.set(kind, {kind, cards:0, unseen:0});
      const group = byKind.get(kind);
      group.cards++;
      if (card.state === 0) group.unseen++;
    }
    const groups = [...byKind.values()].sort((a,b) => b.unseen - a.unseen || a.kind.localeCompare(b.kind));
    const eligible = s.burySiblings
      ? pool.filter(c => !seenPlaces.has(c.place_id) || seenCards.has(c.id))
      : pool;
    const learning = eligible
      .filter((c) => [1, 3].includes(c.state) && c.due <= +now)
      .sort((a, b) => a.due - b.due);
    const review = eligible
      .filter((c) => c.state === 2 && c.due < +end && !seenCards.has(c.id))
      .sort((a, b) => a.due - b.due);
    const due = [...learning, ...(reviewRemaining ? review : [])]
      .map(card => ({
        card,
        rank: shuffle ? createHash("sha256").update(shuffle + ":" + shuffleRank(card.id, day)).digest("hex") : shuffleRank(card.id, day),
      }))
      .sort((a, b) => a.rank.localeCompare(b.rank))
      .map(entry => entry.card);
    const remaining = Math.max(0, s.newPerDay - today.filter(r => r.is_new).length);
    const fresh = !remaining ? [] : eligible
      .filter((c) => c.state === 0)
      .sort((a, b) =>
        shuffleRank(a.id, day).localeCompare(shuffleRank(b.id, day)),
      );
    // Keep the daily shuffle stable across queue reads and restarts, but avoid
    // long runs of one direction whenever the other direction is available.
    const recentModes = today.slice(-2).map(r => r.mode);
    function mixedDirection(pool, separateRepeats = false) {
      if (separateRepeats) {
        const otherPlaces = pool.filter(
          (c) => c.place_id !== today.at(-1)?.place_id,
        );
        if (otherPlaces.length) pool = otherPlaces;
      }
      const other =
        recentModes.length === 2 && recentModes[0] === recentModes[1]
          ? pool.find((c) => c.mode !== recentModes[0])
          : undefined;
      return other || pool[0];
    }
    const nextNew = mixedDirection(fresh),
      nextDue = mixedDirection(due);
    const newCount = s.burySiblings
        ? new Set(fresh.map((c) => c.place_id)).size
        : fresh.length;
    const waiting = eligible
      .filter((c) => [1, 3].includes(c.state) && c.due > +now)
      .sort((a, b) => a.due - b.due);
    // Finish short learning steps when the regular queue runs out. Keep their
    // stored due times intact; only an actual rating updates FSRS memory.
    const early = waiting
      .filter((c) => c.due <= +now + 10 * 60 * 1000)
      .sort((a, b) =>
        shuffleRank(`${a.id}:early:${today.length}`, day).localeCompare(
          shuffleRank(`${b.id}:early:${today.length}`, day),
        ),
      );
    const next =
      remaining && nextNew ? nextNew : nextDue || mixedDirection(early, true);
    return {
      next: next && getCard(next.id),
      ...(heldCandidates && {eligibleHeld:new Set([fresh,due,early].flatMap(list => list.filter(c => heldCandidates.has(c.id)).map(c => c.id)))}),
      ...(candidate && {eligible:[fresh, due, early].some(list => list.some(c => c.id === candidate))}),
      studyPool: {
        places: new Set(pool.map(c => c.place_id)).size,
        cards: pool.length,
        unseen: groups.reduce((count, group) => count + group.unseen, 0),
        byKind: groups,
      },
      studyDay: day,
      nextDayAt: end.toISOString(),
      timeZone: timeZone(),
      counts: {
        new: Math.min(remaining, newCount),
        review: Math.min(review.length, reviewRemaining),
        learning: learning.length + early.length,
      },
      reviewLimit: {
        limit: s.reviewsPerDay,
        reviewed,
        remaining: reviewRemaining,
        deferred: Math.max(0, review.length - reviewRemaining),
      },
      nextLearningAt: waiting[0]
        ? new Date(waiting[0].due).toISOString()
        : null,
      today: activity.length + finishing.length,
    };
  }
  const attempts = new Map();
  const studyLog = createStudyLog(db, clock);
  function openingParent(startKey) {
    if (typeof startKey !== "string" || !/^[a-f0-9]{32}$/.test(startKey)) throw Error("Invalid study start key.");
    return "opening/" + startKey;
  }
  function promptToken(parent, card) {
    return createHash("sha256").update(JSON.stringify([parent, card.id, card.version])).digest("hex");
  }
  function question({ practice = false, placeId, mode, shuffle = "", offline = false, startKey } = {}, queued, previousToken, preview = false, pack = false) {
    if (typeof shuffle !== "string" || shuffle.length > 128) throw Error("Invalid shuffle key.");
    if (startKey !== undefined) {
      if (practice || offline) throw Error("A study start key is for scheduled online questions.");
      previousToken = openingParent(startKey);
    }
    queued ??= queue(shuffle);
    let card;
    if (practice) {
      const ps = new Map(places().map((p) => [p.id, p]));
      const eligible = cards().filter(
        (c) =>
          !ps.get(c.place_id).archived &&
          (c.mode !== "outline" || hasCountryOutline(ps.get(c.place_id))) &&
          (!placeId || c.place_id === placeId) &&
          (!mode || c.mode === mode),
      );
      card = eligible[Math.floor(Math.random() * eligible.length)];
    } else card = queued.next;
    if (!card) {
      const q = queued;
      return {
        card: null,
        counts: q.counts,
        nextLearningAt: q.nextLearningAt,
        nextDayAt: q.nextDayAt,
        reviewLimit: q.reviewLimit,
      };
    }
    const p = place(card.place_id),
      token = previousToken ? promptToken(previousToken, card) : randomUUID();
    const config = settings();
    const subdivision = subdivisionKind(p);
    const studyPlace = subdivision && p.kind !== subdivision && config.kinds.includes(subdivision) ? {...p, kind:subdivision} : p;
    if (!preview && (!previousToken || !db.prepare("SELECT 1 FROM study_attempts WHERE id=?").get(token))) {
      studyLog.start(token, card, studyPlace, config, practice, pack ? {
        issuedAt:clock().toISOString(), expiresAt:queued.nextDayAt, geometryType:p.geometry?.type,
        targetHash:offlineTargetHash(p),
      } : undefined);
      if (!pack) attempts.set(token, { card, practice, started: +clock(), checked: false });
    }
    if (attempts.size > 1000) attempts.delete(attempts.keys().next().value);
    return {
      token,
      practice,
      ...(offline === true && ["identify", "locate"].includes(card.mode) && {
        offlinePlace: {name:p.name, geometry:p.geometry, center:p.center},
      }),
      card: {
        id: card.id,
        mode: card.mode,
        state: card.state,
        version: card.version,
        kind: studyPlace.kind,
        ...(studyPlace.kind === subdivision && {mapBounds:(p.id === "alaska" || p.id === "hawaii") ? subdivisionBounds[p.id] : subdivisionBounds[subdivision]}),
        name: ["locate", "capital", "flag", "define", "population"].includes(card.mode) ? p.name : null,
        ...(card.mode === "population" && {country:p.region, year:p.population.year, area:p.population.area}),
        ...(card.mode === "term" && {definition:p.info, example:vocabularyExample(p, true)}),
        ...(card.mode === "define" && {definitions:definitionChoices(p, token), example:vocabularyExample(p)}),
        ...(card.mode === "fromCapital" && { capital: facts[p.id].capital, hint: facts[p.id].capital_hint }),
        ...(card.mode === "fromFlag" && { flag: facts[p.id].flag }),
        ...(card.mode === "flag" && { choices: flagChoices(p.id, token) }),
        geometry: ["identify", "outline"].includes(card.mode) ? p.geometry : null,
        center: card.mode === "identify" ? p.center : null,
        approximate: p.approximate,
        trace: card.mode === "locate" && p.geometry.type === "MultiLineString",
        small: p.small,
      },
      counts: queued.counts,
    };
  }
  function loadAttempt(token) {
    if (typeof token !== "string") return;
    if (attempts.has(token)) return attempts.get(token);
    const row = db.prepare("SELECT * FROM study_attempts WHERE id=?").get(token);
    if (!row) return;
    const current = getCard(row.card_id);
    const stored = parse(row.snapshot);
    if (stored.offline) throw Error("Sync this downloaded question using offline review.");
    const snapshot = stored.card;
    const last = db.prepare("SELECT result, at FROM study_checks WHERE attempt_id=? ORDER BY sequence DESC LIMIT 1").get(token);
    const attempt = {
      card: { ...current, ...snapshot },
      practice: Boolean(row.practice),
      started: Date.parse(row.started_at),
      checked: Boolean(last),
      checkedAt: last ? Date.parse(last.at) : undefined,
      result: last && parse(last.result),
    };
    if (row.rating !== null) {
      if (row.practice) attempt.saved = { practice: true };
      else {
        const review = db.prepare(`SELECT after_card, undone, x.review_id AS conflict FROM reviews r
          LEFT JOIN offline_review_conflicts x ON r.id=x.review_id WHERE r.id=?`).get(row.review_id);
        if (!review || review.undone) throw Error("This review was undone. Load a new card.");
        attempt.saved = { card: parse(review.after_card), ...(review.conflict && {offlineConflict:true}) };
      }
    }
    return attempt;
  }
  function evaluate(a, p, answer) {
    const result = checkAnswer(p, a.card.mode, answer);
    if (result.correct === false && !result.revealed &&
        ["identify", "fromCapital", "fromFlag", "outline", "term"].includes(a.card.mode) &&
        placeSpellingHint(answer.text, p, places)) {
      result.spellingHint = true;
      result.message = "Close spelling. Compare your answer with the name shown.";
    }
    if (a.card.mode === "population") result.population = populationFeedback(p, places());
    if (a.card.mode === "locate" && result.correct === false && !answer.reveal) {
      const pack = subdivisionKind(p);
      const matches = places().filter(candidate => {
        const area = pinAreas.get(candidate.geometry);
        if (!area || candidate.archived || candidate.approximate) return false;
        const eligible = ["country","territory","water"].includes(candidate.kind) ||
          (pack && subdivisionKind(candidate) === pack) || (p.kind === "lake" && candidate.kind === "lake");
        return eligible && booleanPointInPolygon(answer.point, area);
      });
      const lakes = matches.filter(candidate => candidate.kind === "lake");
      const land = matches.filter(candidate => ["country", "territory"].includes(candidate.kind));
      const states = pack ? matches.filter(candidate => subdivisionKind(candidate) === pack) : [];
      const candidates = states.length ? states : lakes.length ? lakes : land.length ? land : matches;
      const names = candidates.map(candidate => candidate.name);
      if (names.length) result.message = `Your pin is in ${names.join(" / ")}.`;
    }
    return result;
  }
  function prepareUpcoming(token, card, shuffle, limit, now = clock(), inputs = queueInputs(now)) {
    if (typeof shuffle !== "string" || shuffle.length > 128) throw Error("Invalid preview shuffle.");
    const prompts = [], finishing = [card];
    while (prompts.length < limit) {
      const queued = queue(shuffle, finishing, {now, inputs}), next = queued.next;
      // The order of early repeats depends on grades and time spent answering.
      if (!next || ([1,3].includes(next.state) && next.due > +now)) break;
      const prompt = question({shuffle}, queued, token, true);
      prompts.push({token:prompt.token, card:prompt.card});
      finishing.push(next);
      token = prompt.token;
    }
    return prompts;
  }
  function upcoming(token, shuffle, limit = 4, includePinGeometry = false, heldTokens = [], startKey) {
    if (!Number.isInteger(limit) || limit < 0 || limit > 4) throw Error("Invalid preview limit.");
    if (!Array.isArray(heldTokens) || heldTokens.length > 4 || heldTokens.some(t => typeof t !== "string"))
      throw Error("Invalid held preview tokens.");
    const now = clock();
    let inputs, attempt = loadAttempt(token);
    if (!attempt && startKey !== undefined) {
      inputs = queueInputs(now);
      const parent = openingParent(startKey), first = queue(shuffle, [], {now,inputs}).next;
      if (first && promptToken(parent, first) === token) attempt = {card:first};
    }
    const active = attempt && !attempt.practice && !attempt.saved;
    const prompts = active && limit ? prepareUpcoming(token, attempt.card, shuffle, limit, now, inputs)
      .map(prompt => heldTokens.includes(prompt.token) ? {token:prompt.token} : prompt) : [];
    if (!includePinGeometry) return prompts;
    const card = active && attempt.card;
    if (card && card.mode === "locate" && getCard(card.id).version === card.version) {
      return {prompts, pinGeometry:{version:card.version, geometry:place(card.place_id).geometry}};
    }
    return {prompts};
  }
  function pinOutlines(cards) {
    if (!Array.isArray(cards) || cards.length > 4) throw Error("Expected up to four pin cards.");
    const find = db.prepare("SELECT place_id FROM cards WHERE id=? AND version=? AND mode='locate'");
    const outlines = [];
    for (const card of cards) {
      if (typeof card?.id !== "string" || !Number.isSafeInteger(card.version)) throw Error("Invalid pin card.");
      const current = find.get(card.id, card.version);
      if (current) outlines.push({id:card.id, version:card.version, geometry:place(current.place_id).geometry});
    }
    return outlines;
  }
  function check(token, answer, {checkId, elapsedMs, previewShuffle, preparedToken, questionGeometryVersion} = {}) {
    if (previewShuffle !== undefined && (typeof previewShuffle !== "string" || previewShuffle.length > 128))
      throw Error("Invalid preview shuffle.");
    const a = loadAttempt(token);
    if (!a) throw Error("Question expired. Load a new card.");
    if (a.saved) throw Error("This question has already been rated.");
    const p = place(a.card.place_id);
    if (checkId !== undefined && (typeof checkId !== "string" || !/^[a-z0-9-]{1,64}$/i.test(checkId)))
      throw Error("Invalid check ID.");
    if (elapsedMs !== undefined && (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0))
      throw Error("Invalid answer duration.");
    const id = checkId && token + "/" + checkId;
    const prior = id && db.prepare("SELECT answer,result FROM study_checks WHERE id=?").get(id);
    if (prior && !isDeepStrictEqual(parse(prior.answer), answer))
      throw Error("This check ID was already used for a different answer.");
    a.result = prior ? parse(prior.result) : evaluate(a, p, answer);
    const now = clock();
    if (!prior) studyLog.check(token, answer, a.result, id, elapsedMs);
    a.checked = true;
    a.checkedAt = +now;
    const prepared = !a.practice && previewShuffle !== undefined
      ? prepareUpcoming(token, a.card, previewShuffle, 1, now)[0] : null;
    const reuseGeometry = questionGeometryVersion === a.card.version && ["identify","outline","locate"].includes(a.card.mode)
      && getCard(a.card.id).version === a.card.version;
    return {
      ...a.result,
      ...(prepared && (prepared.token === preparedToken ? {preparedToken} : {prepared})),
      ...(reuseGeometry && {reuseQuestionGeometry:true}),
      ...(Object.hasOwn(optionalModes, a.card.mode) && { facts: facts[p.id] }),
      ...(p.kind === "vocabulary" && {example:vocabularyExample(p)}),
      place: reuseGeometry ? {...p, geometry:undefined} : p,
      intervals:ratingIntervals(a.card, now),
    };
  }
  function ratingIntervals(card, now) {
    const next = scheduler().repeat(hydrate(card.memory), now);
    return [1, 2, 3, 4].map((r) => {
      const card = scheduleStudyDay(next[r].card, now);
      return {
        rating: r,
        due: card.due,
        days: card.state === 2 ? card.scheduled_days : null,
        seconds: Math.max(0, (+card.due - +now) / 1000),
      };
    });
  }
  function recordRating(token, grade) {
    const a = loadAttempt(token);
    if (!a || !a.checked)
      throw Error("Check or reveal the answer before rating it.");
    if (a.saved) return a.saved;
    if (![1, 2, 3, 4].includes(grade))
      throw Error("Rating must be 1 (Again), 2 (Hard), 3 (Good), or 4 (Easy).");
    if (a.practice) {
      studyLog.rate(token, grade);
      a.saved = { practice: true };
      return a.saved;
    }
    const current = getCard(a.card.id);
    if (current.version !== a.card.version) {
      // The phone won this exact scheduling transition while an online prompt
      // was open. Preserve both answers without applying the same FSRS step twice.
      const offlineWon = current.version === a.card.version + 1 && db.prepare(`
        SELECT 1 FROM reviews r JOIN study_attempts a ON a.review_id=r.id
        WHERE r.card_id=? AND r.undone=0 AND json_extract(r.before_card,'$.version')=?
        AND json_extract(r.after_card,'$.version')=? AND (json_extract(a.snapshot,'$.offline.status')='applied' OR json_extract(a.snapshot,'$.deviceStatus')='applied')
      `).get(current.id, a.card.version, current.version);
      if (offlineWon && !current.suspended && !place(current.place_id).archived) {
        const now = clock();
        tx(() => writeRating(token, current, grade, a.result, now, +now - a.started, true));
        a.saved = {card:current, offlineConflict:true};
        return a.saved;
      }
      throw Error("This card changed in another session. Load it again.");
    }
    if (current.suspended || place(current.place_id).archived)
      throw Error("This card is paused or archived.");
    const config = settings();
    const dailyReviewCount = () => db.prepare(`
      SELECT DISTINCT card_id FROM reviews WHERE day=? AND undone=0 AND json_extract(before_card,'$.state')=2
      AND id NOT IN (SELECT review_id FROM offline_review_conflicts)
    `).all(studyDay(clock())).filter(r => cardDeck(r.card_id.split(":").at(-1)) === config.activeDeck).length;
    if (current.state === 2 && dailyReviewCount() >= config.reviewsPerDay)
      throw Error("Daily review limit reached. Raise it in Settings or continue after 4am.");
    const now = clock();
    tx(() => writeRating(token, current, grade, a.result, now, +now - a.started, false));
    a.saved = { card: getCard(current.id) };
    return a.saved;
  }
  // Called in the same transaction as the first check/receipt for offline ratings.
  function writeRating(token, current, grade, result, at, duration, conflict, reviewId = randomUUID(), day = studyDay(at)) {
    let after = current;
    if (!conflict) {
      const scheduled = scheduleStudyDay(scheduler().next(hydrate(current.memory), at, grade).card, at);
      after = {...current, memory:scheduled, due:+scheduled.due, state:scheduled.state,
        reps:scheduled.reps, version:current.version + 1};
      saveCard(after);
    }
    db.prepare(`INSERT INTO reviews(id,card_id,place_id,at,day,grade,correct,is_new,before_card,after_card,duration_ms)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(reviewId, current.id, current.place_id, at.toISOString(), day,
      grade, result.correct === null ? null : Number(result.correct), Number(!conflict && current.state === 0),
      encode(current), encode(after), Math.min(3600000, Math.max(0, duration)));
    if (conflict) db.prepare("INSERT INTO offline_review_conflicts VALUES(?)").run(reviewId);
    studyLog.rate(token, grade, reviewId, at);
  }
  function offlinePack(shuffle = "") {
    if (typeof shuffle !== "string" || shuffle.length > 128) throw Error("Invalid shuffle key.");
    return tx(() => {
      const now = clock(), inputs = queueInputs(now), questions = [], finishing = [];
      while (questions.length < 4) {
        const q = queue(shuffle, finishing, {now, inputs, mapOnly:true});
        if (!q.next || ([1,3].includes(q.next.state) && q.next.due > +now)) break;
        questions.push(question({shuffle, offline:true}, q, undefined, false, true));
        finishing.push(q.next);
      }
      return {questions, studyDay:studyDay(now), nextDayAt:nextStudyDay(now).toISOString()};
    });
  }
  function applyOfflineReview(input) {
    const row = typeof input.token === "string" && db.prepare("SELECT * FROM study_attempts WHERE id=?").get(input.token);
    const snapshot = row && parse(row.snapshot);
    if (!snapshot?.offline) throw Object.assign(Error("Unknown offline question for this account."), {status:404});
    const issued = snapshot.offline, e = offlineEvent(input, issued, clock);
    if (row.review_id) {
      if (issued.receipt !== e.fingerprint) throw Object.assign(Error("This offline question already has a different rating or answer."), {status:409, retry:false});
      return {status:issued.status};
    }
    const current = getCard(row.card_id), p = place(row.place_id);
    const targetChanged = issued.targetHash !== offlineTargetHash(p);
    // Check names against the issued aliases. A changed map can no longer be
    // graded objectively; validate the pin/trace and keep the self-rating.
    const target = targetChanged ? {...p, ...snapshot.place, approximate:true,
      geometry:{type:issued.geometryType === "MultiLineString" ? "MultiLineString" : "Point"},
      ...(row.mode === "locate" && {kind:"region"})} : p;
    const result = checkAnswer(target, row.mode, e.answer);
    const conflict = targetChanged || current.version !== snapshot.card.version || Date.parse(current.memory.last_review) > +e.end ||
      +e.start >= Date.parse(issued.expiresAt) || !queue("", [], {now:e.end, candidate:current.id}).eligible;
    issued.receipt = e.fingerprint;
    issued.status = conflict ? "conflict" : "applied";
    db.prepare("UPDATE study_attempts SET started_at=?,snapshot=? WHERE id=?")
      .run(e.start.toISOString(), encode(snapshot), row.id);
    studyLog.check(row.id, e.answer, result, undefined, +e.checkedAt - +e.start, e.checkedAt);
    writeRating(row.id, current, e.rating, result, e.end, +e.end - +e.start, conflict);
    return {status:issued.status};
  }
  function exchangeOffline({events = [], held = [], limit = 0, shuffle = ""}) {
    if (!Array.isArray(events) || events.length > 8 || !Array.isArray(held) || held.length > 16 ||
        !Number.isInteger(limit) || limit < 0 || limit > 8 || typeof shuffle !== "string" || shuffle.length > 128)
      throw Error("Invalid study batch.");
    return tx(() => {
      const receipts = events.map(event => settle({token:event?.token},
        () => ({token:event.token, ...applyOfflineReview(event)})));
      const now = clock(), finishing = [], questions = [], invalid = [];
      const outstanding = db.prepare("SELECT card_id,snapshot,review_id FROM study_attempts WHERE id=?");
      const waiting = [];
      for (const token of new Set(held)) {
        const row = typeof token === "string" && outstanding.get(token);
        if (!row) throw Error("Unknown held question.");
        const snapshot = parse(row.snapshot);
        if (!snapshot.offline) throw Error("Unknown held question.");
        if (!row.review_id) waiting.push({token, card:getCard(row.card_id), snapshot});
      }
      const inputs = queueInputs(now);
      const baseline = queue(shuffle, [], {now, inputs, heldCandidates:new Set(waiting.map(w => w.card.id))});
      for (const {token, card, snapshot} of waiting) {
        if (Date.parse(snapshot.offline.expiresAt) <= +now || card.version !== snapshot.card.version ||
            !baseline.eligibleHeld.has(card.id)) invalid.push(token);
        else finishing.push(card);
      }
      delete baseline.eligibleHeld;
      const needed = Math.max(0, limit - finishing.length);
      while (questions.length < needed) {
        const q = finishing.length ? queue(shuffle, finishing, {now, inputs}) : baseline;
        if (!q.next) break;
        const prompt = question({shuffle}, q, undefined, false, true);
        const p = place(q.next.place_id);
        prompt.offlinePlace = p;
        if (prompt.card.geometry) {
          delete prompt.card.geometry;
          prompt.card.useAnswerGeometry = true;
        }
        prompt.feedback = {intervals:ratingIntervals(q.next, now),
          ...(p.kind === "vocabulary" && {example:vocabularyExample(p)}),
          ...(Object.hasOwn(optionalModes, q.next.mode) && {facts:facts[p.id]}),
          ...(q.next.mode === "population" && {population:populationFeedback(p, places())})};
        questions.push(prompt);
        finishing.push(q.next);
      }
      return {receipts, questions, invalid, nextDayAt:baseline.nextDayAt, stats:stats(baseline)};
    });
  }
  // A phone can have studied an optional deck that this account has never opened.
  // Materialize only public templates. Private card state never comes from the device.
  function deviceCard(id) {
    if (!db.prepare("SELECT 1 FROM cards WHERE id=?").get(id)) {
      const [placeId, mode] = id.split(":");
      const kind = Object.keys(subdivisionPacks).find(k => subdivisionPacks[k].some(p => p.id === placeId))
        ?? physicalPlaces.find(p => p.id === placeId)?.kind ?? (lakePlaces.some(p => p.id === placeId) ? "lake" : null);
      const country = placeId.startsWith("city-") && Object.keys(cities).find(code =>
        cities[code].some(([key]) => "city-" + key === placeId));
      installMapPacks({...defaults, modes:[mode], cityCountries:country ? [country] : [], kinds:kind ? [kind] : []});
      if (mode === "outline" || Object.hasOwn(optionalModes,mode)) addOptionalCards([mode]);
    }
    return getCard(id);
  }
  function linkDevice({profile, settings:preferences, games = [], paused = []}) {
    const key = deviceProfileKey(profile);
    return tx(() => {
      if (db.prepare("SELECT 1 FROM meta WHERE key=?").get(key)) return {profile};
      if (!db.prepare("SELECT 1 FROM reviews LIMIT 1").get() && isDeepStrictEqual(settings(), defaults)) {
        const s = validateSettings(preferences);
        installMapPacks(s);
        addOptionalCards(s.modes);
        db.prepare("UPDATE settings SET data=? WHERE id=1").run(encode(s));
        if (!Array.isArray(paused)) throw Error("Invalid paused cards.");
        for (const id of paused) {
          deviceCard(id);
          db.prepare("UPDATE cards SET suspended=1,version=version+1 WHERE id=? AND suspended=0").run(id);
        }
      }
      continents.mergeSolved(games);
      db.prepare("INSERT INTO meta(key,value) VALUES(?,?)").run(key,"1");
      return {profile};
    });
  }
  function importDeviceReviews({profile, events}) {
    const key = deviceProfileKey(profile);
    if (!Array.isArray(events) || !events.length || events.length > 8) throw Error("Send one to eight device reviews.");
    return tx(() => {
      if (!db.prepare("SELECT 1 FROM meta WHERE key=?").get(key)) throw Error("Link the device profile first.");
      const receipts = events.map(raw => settle({id:raw?.id}, () => {
        const e = deviceEvent(raw, clock()), token = "device/" + e.id;
        const prior = db.prepare("SELECT snapshot FROM study_attempts WHERE id=?").get(token);
        if (prior) {
          const s = parse(prior.snapshot);
          if (s.deviceReceipt !== e.receipt || s.deviceProfile !== profile)
            throw Object.assign(Error("This review ID was already used for a different event."), {status:409, retry:false});
          return {id:e.id, status:s.deviceStatus};
        }
        const card = deviceCard(e.cardId), p = place(card.place_id);
        const previous = db.prepare(`SELECT r.id, r.after_card FROM reviews r
          LEFT JOIN offline_review_conflicts c ON r.id=c.review_id WHERE card_id=? AND undone=0 AND c.review_id IS NULL
          ORDER BY r.rowid DESC LIMIT 1`).get(card.id);
        const sameSchedule = previous ? previous.id === e.parent && parse(previous.after_card).version === card.version
          : e.parent === null && card.state === 0 && card.version === 0;
        const conflict = !sameSchedule || card.suspended || p.archived || Date.parse(card.memory.last_review) > Date.parse(e.at);
        const status = conflict ? "conflict" : "applied";
        studyLog.start(token,card,p,settings(),false);
        db.prepare(`UPDATE study_attempts SET started_at=?,snapshot=json_set(snapshot,
          '$.deviceProfile',?,'$.deviceReceipt',?,'$.deviceStatus',?) WHERE id=?`).run(e.started,profile,e.receipt,status,token);
        let result;
        for (const c of e.checks) {
          result = checkAnswer(p,card.mode,c.answer);
          studyLog.check(token,c.answer,result,undefined,c.elapsed,new Date(c.at));
        }
        writeRating(token,card,e.grade,result,new Date(e.at),Date.parse(e.at)-Date.parse(e.started),conflict,e.id,e.day);
        return {id:e.id,status};
      }));
      return {profile, receipts};
    });
  }
  function review(token, grade) {
    const saved = recordRating(token, grade);
    return saved.practice ? saved : {...saved, counts: queue().counts};
  }
  function undo() {
    const r = db
      .prepare(
        "SELECT * FROM reviews WHERE undone=0 ORDER BY rowid DESC LIMIT 1",
      )
      .get();
    if (!r) throw Error("No review to undo.");
    const before = parse(r.before_card),
      current = getCard(r.card_id);
    tx(() => {
      if (!db.prepare("SELECT 1 FROM offline_review_conflicts WHERE review_id=?").get(r.id)) saveCard({
        ...before,
        suspended: current.suspended,
        version: current.version + 1,
      });
      db.prepare("UPDATE reviews SET undone=1 WHERE id=?").run(r.id);
    });
    attempts.clear();
    return { card: getCard(r.card_id), place: place(r.place_id) };
  }
  function stats(queued = queue()) {
    const totals = db.prepare(`
      SELECT count(*) AS cards,
        count(*) FILTER (WHERE c.state=2 AND c.suspended=0 AND p.archived=0) AS learned,
        count(*) FILTER (WHERE c.state IN (1,3) AND c.suspended=0 AND p.archived=0) AS learning,
        count(*) FILTER (WHERE c.state=0 AND c.suspended=0 AND p.archived=0) AS new
      FROM cards c JOIN places p ON p.id=c.place_id`).get(),
      history = db
        .prepare(
          "SELECT day,count(*) AS count,sum(grade>1) AS recalled,sum(is_new) AS introduced FROM reviews WHERE undone=0 GROUP BY day ORDER BY day DESC",
        )
        .all(),
      today = history.find((d) => d.day === studyDay(clock()));
    return {
      places: places().filter(p => !p.archived).length,
      ...totals,
      reviews: history.reduce((n, d) => n + d.count, 0),
      today: today?.count ?? 0,
      recall: today?.count
        ? Math.round((today.recalled / today.count) * 100)
        : null,
      history,
      ...queued,
      next: undefined,
    };
  }
  const continents = continentGame(db, tx, places, checkAnswer);
  const exportData = () => ({
    format: "bunny-geo",
    schemaVersion,
    version: 2,
    exportedAt: clock().toISOString(),
    settings: settings(),
    places: places(),
    cards: cards(),
    reviews: db.prepare("SELECT r.*, x.review_id IS NOT NULL AS offline_conflict FROM reviews r LEFT JOIN offline_review_conflicts x ON r.id=x.review_id ORDER BY r.rowid").all(),
    studyLog: studyLog.exportData(),
    continentGame: continents.backup(),
    linkedDevices: db.prepare("SELECT key FROM meta WHERE key LIKE 'device-link/%'").all().map(row => row.key.slice(12)),
    ...Object.fromEntries(Object.entries(sections).map(([name, section]) => [name, section.backup()])),
  });
  // Throws unless memory is scheduling memory the scheduler accepts.
  function validateMemory(memory) {
    if (!Number.isFinite(+new Date(memory?.due)) || ![0, 1, 2, 3].includes(memory?.state) ||
        !Number.isInteger(memory?.reps) || memory.reps < 0)
      throw Error("Invalid card in backup.");
    for (const key of ["stability", "difficulty", ...(Object.hasOwn(memory, "elapsed_days") ? ["elapsed_days"] : []),
        "scheduled_days", "learning_steps", "lapses"])
      if (!Number.isFinite(memory[key]) || memory[key] < 0) throw Error("Invalid scheduling memory in backup.");
    if (memory.last_review && !Number.isFinite(+new Date(memory.last_review))) throw Error("Invalid last review date.");
    scheduler().repeat(hydrate(memory), new Date(Math.max(+clock(), +new Date(memory.last_review || 0))));
  }
  // Throws unless r is a well-formed review of one of the given cards. validateCard checks
  // the card as it was before and after the rating.
  function validateReview(r, cardIds, placeIds, validateCard = card => validateMemory(card.memory)) {
    if (
      typeof r?.id !== "string" || !cardIds.has(r.card_id) || !placeIds.has(r.place_id) ||
      ![1, 2, 3, 4].includes(r.grade) || !Number.isFinite(+new Date(r.at)) ||
      typeof r.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.day) ||
      ![0, 1, null].includes(r.correct) || ![0, 1].includes(r.is_new) || ![0, 1].includes(r.undone ?? 0) ||
      (r.offline_conflict !== undefined && ![0, 1].includes(r.offline_conflict)) ||
      !Number.isInteger(r.duration_ms) || r.duration_ms < 0
    )
      throw Error("Invalid review in backup.");
    for (const side of [parse(r.before_card), parse(r.after_card)]) {
      if (side?.id !== r.card_id || side.place_id !== r.place_id) throw Error("Review belongs to another card.");
      validateCard(side);
    }
  }
  const insertReview = (r, day) => {
    db.prepare("INSERT INTO reviews VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(r.id, r.card_id, r.place_id, r.at, day,
      r.grade, r.correct, r.is_new, r.before_card, r.after_card, r.duration_ms, r.undone ?? 0);
    if (r.offline_conflict) db.prepare("INSERT INTO offline_review_conflicts VALUES(?)").run(r.id);
  };
  // A phone's progress without the place catalog: settings, the schedule of every card
  // that has one, ratings, the study log and games. A new install restores it into
  // whatever catalog it ships, by card ID.
  function progressBackup() {
    return {
      format: "bunny-geo-progress",
      version: 1,
      exportedAt: clock().toISOString(),
      settings: settings(),
      cards: db.prepare("SELECT id,memory,suspended FROM cards WHERE reps>0 OR state<>0 OR suspended=1 ORDER BY id").all()
        .map(c => ({id:c.id, memory:parse(c.memory), suspended:!!c.suspended})),
      reviews: db.prepare("SELECT r.*, x.review_id IS NOT NULL AS offline_conflict FROM reviews r LEFT JOIN offline_review_conflicts x ON r.id=x.review_id ORDER BY r.rowid").all(),
      studyLog: studyLog.exportData(),
      continentGame: continents.backup(),
    };
  }
  // Puts a progress backup into this collection, which must have no ratings yet. Cards,
  // ratings and attempts for entries this catalog lacks are left out and counted.
  function restoreProgress(data) {
    if (data?.format !== "bunny-geo-progress" || data.version !== 1 || !Array.isArray(data.cards) ||
        !Array.isArray(data.reviews) || !Array.isArray(data.studyLog?.attempts) || !Array.isArray(data.studyLog?.checks))
      throw Error("This is not a supported progress backup.");
    if (db.prepare("SELECT 1 FROM reviews LIMIT 1").get())
      throw Error("Progress can only be restored into a collection without ratings.");
    const restoredSettings = validateSettings(data.settings);
    const result = tx(() => {
      db.prepare("UPDATE settings SET data=? WHERE id=1").run(encode(restoredSettings));
      installMapPacks(restoredSettings);
      addOptionalCards(restoredSettings.modes);
      placeCache = catalogCache = undefined;
      const known = new Map(db.prepare("SELECT id,place_id FROM cards").all().map(c => [c.id, c.place_id]));
      const cardIds = new Set(known.keys()), placeIds = new Set(places().map(p => p.id));
      const cards = data.cards.filter(c => known.has(c?.id));
      const setCard = db.prepare("UPDATE cards SET memory=?,due=?,state=?,reps=?,suspended=? WHERE id=?");
      for (const c of cards) {
        validateMemory(c.memory);
        setCard.run(encode(c.memory), +new Date(c.memory.due), c.memory.state, c.memory.reps, c.suspended ? 1 : 0, c.id);
      }
      const reviews = data.reviews.filter(r => known.get(r?.card_id) === r.place_id);
      const reviewIds = new Map();
      for (const r of reviews) {
        validateReview(r, cardIds, placeIds);
        if (reviewIds.has(r.id)) throw Error("Invalid review in backup.");
        reviewIds.set(r.id, r);
        // The saved study day keeps each rating's upload identical to the original.
        insertReview(r, r.day);
      }
      const attempts = data.studyLog.attempts.filter(a =>
        known.get(a?.card_id) === a.place_id && (a.review_id === null || reviewIds.has(a.review_id)));
      const attemptIds = new Set(attempts.map(a => a.id));
      const log = {attempts, checks:data.studyLog.checks.filter(c => attemptIds.has(c?.attempt_id))};
      validateStudyLog(log, cardIds, placeIds, reviewIds);
      studyLog.restore(log);
      continents.restore(data.continentGame ?? [], placeIds);
      return {cards:cards.length, reviews:reviews.length,
        leftOut:{cards:data.cards.length - cards.length, reviews:data.reviews.length - reviews.length}};
    });
    placeCache = catalogCache = undefined;
    attempts.clear();
    return result;
  }
  function restore(data) {
    if (
      !["bunny-geo", "migs-geo"].includes(data?.format) ||
      ![1, 2].includes(data.version) ||
      !Array.isArray(data.cards) ||
      !Array.isArray(data.places) ||
      !Array.isArray(data.reviews)
    )
      throw Error("This is not a supported bunnygeo backup.");
    const restoredSettings = validateSettings(data.settings);
    const ids = new Set(data.places.map((p) => p.id));
    if (ids.size !== data.places.length) throw Error("Duplicate place IDs.");
    const populationIds = new Set(data.places.filter(p => p.kind === "population").map(p => p.id));
    const vocabIds = new Set(data.places.filter(p => p.kind === "vocabulary").map(p => p.id));
    for (const p of data.places) {
      if (p.kind === "population") {
        validatePopulation(p);
        if (p.geometry !== null || p.center !== null) throw Error("Invalid population entry.");
      } else if (p.kind === "vocabulary") {
        if (p.geometry !== null || p.center !== null || typeof p.info !== "string" || !p.info.trim()) throw Error("Invalid vocabulary entry.");
      } else {
        validateGeometry(p.geometry);
        validateGeometry({ type: "Point", coordinates: p.center });
      }
      if (
        typeof p.id !== "string" ||
        !/^[\w-]{1,100}$/.test(p.id) ||
        typeof p.name !== "string" ||
        !p.name ||
        p.name.length > 160 ||
        typeof p.info !== "string" ||
        typeof p.region !== "string" ||
        !Array.isArray(p.tags) ||
        p.tags.some((t) => typeof t !== "string") ||
        !Array.isArray(p.aliases) ||
        p.aliases.some((a) => typeof a !== "string") ||
        !["country", "territory", "water", "region","river","range","desert","lake","city",...Object.keys(subdivisionPacks),"vocabulary","population"].includes(p.kind)
      )
        throw Error("Invalid place in backup.");
    }
    function validCard(c) {
      if (
        !c ||
        !ids.has(c.place_id) ||
        !modes.includes(c.mode) ||
        (c.mode === "population") !== populationIds.has(c.place_id) ||
        vocabularyModes.includes(c.mode) !== vocabIds.has(c.place_id) ||
        (Object.hasOwn(optionalModes,c.mode) && !facts[c.place_id]?.[optionalModes[c.mode]]) ||
        c.id !== `${c.place_id}:${c.mode}` ||
        !Number.isInteger(c.version) ||
        c.version < 0
      )
        throw Error("Invalid card in backup.");
      validateMemory(c.memory);
    }
    const cids = new Set();
    for (const c of data.cards) {
      if (cids.has(c.id)) throw Error("Duplicate card IDs.");
      validCard(c);
      cids.add(c.id);
    }
    const rids = new Set();
    for (const r of data.reviews) {
      if (rids.has(r?.id)) throw Error("Invalid review in backup.");
      validateReview(r, cids, ids, validCard);
      rids.add(r.id);
    }
    const logData =
      data.version === 2 ? data.studyLog : { attempts: [], checks: [] };
    validateStudyLog(
      logData,
      cids,
      ids,
      new Map(data.reviews.map((r) => [r.id, r])),
    );
    tx(() => {
      studyLog.clear();
      db.exec("DELETE FROM reviews;DELETE FROM cards;DELETE FROM places;");
      for (const p of data.places)
        db.prepare("INSERT INTO places VALUES(?,?,?)").run(
          p.id,
          encode(p),
          p.archived ? 1 : 0,
        );
      for (const c of data.cards)
        db.prepare("INSERT INTO cards VALUES(?,?,?,?,?,?,?,?,?)").run(
          c.id,
          c.place_id,
          c.mode,
          encode(c.memory),
          +new Date(c.memory.due),
          c.memory.state,
          c.memory.reps,
          c.suspended ? 1 : 0,
          (c.version ?? 0) + 1,
        );
      for (const r of data.reviews) insertReview(r, studyDay(new Date(r.at)));
      db.prepare("UPDATE settings SET data=? WHERE id=1").run(
        encode(restoredSettings),
      );
      studyLog.restore(logData);
      for (const [name, section] of Object.entries(sections)) section.restore(data[name] ?? []);
      continents.restore(data.continentGame ?? [], ids);
      db.prepare("DELETE FROM meta WHERE key LIKE 'device-link/%'").run();
      for (const id of data.linkedDevices ?? []) db.prepare("INSERT INTO meta VALUES(?,?)").run(deviceProfileKey(id),"1");
      repair(data.schemaVersion ?? 0);
      if (restoredSettings.modes.some(mode => vocabularyModes.includes(mode))) installMissingPlaces(vocabularyPlaces);
    });
    placeCache = catalogCache = undefined;
    attempts.clear();
    return { restored: true, places: ids.size, cards: cids.size };
  }
  function installMapPacks(s) {
    const cityPlaces = s.cityCountries.flatMap(country => cities[country].map(([id,name,lon,lat]) => ({
      id:"city-"+id, name, countryCode:country, kind:"city", region:cityRegions[country] || "World",
      aliases:[], tags:[], small:false, approximate:false, archived:false,
      source:"Natural Earth populated places", info:"",
      geometry:{type:"Point",coordinates:[lon,lat]}, center:[lon,lat],
    })));
    const words = s.modes.some(mode => vocabularyModes.includes(mode)) ? vocabularyPlaces : [];
    const populations = s.modes.includes("population") ? populationPlaces : [];
    const states = s.kinds.flatMap(kind => subdivisionPacks[kind] ?? []);
    installMissingPlaces([...states, ...words, ...populations, ...physicalPlaces.filter(p=>s.kinds.includes(p.kind)), ...(s.kinds.some(k => k === "lake" || k === "smallLake") ? lakePlaces : []), ...cityPlaces]);
  }
  function installMissingPlaces(entries) {
    const installed = db.prepare("SELECT id FROM places WHERE id=?");
    for (const p of entries) {
      if (installed.get(p.id)) continue;
      db.prepare("INSERT INTO places VALUES(?,?,0)").run(p.id, encode(p));
      for (const mode of defaultCardModes(p.kind)) {
        const memory = createEmptyCard(clock());
        db.prepare("INSERT INTO cards(id,place_id,mode,memory,due,state) VALUES(?,?,?,?,?,0)")
          .run(p.id+":"+mode,p.id,mode,encode(memory),+memory.due);
      }
      placeCache = catalogCache = undefined;
    }
  }
  tx(() => installMapPacks(settings()));
  return {
    continents,
    transaction: tx,
    placeStudyStatus,
    studyCatalog,
    applyStudyCatalog,
    populations: () => {
      const entries = new Map(populationPlaces.map(p => [p.id, p]));
      for (const p of places()) {
        if (p.kind === "population" && !p.archived) entries.set(p.id, p);
        else entries.delete(p.id);
      }
      return [...entries.values()].map(p => ({id:p.id, name:p.name, country:p.region, ...p.population, source:p.source}));
    },
    vocabulary: () => {
      const terms = new Map(vocabularyPlaces.map(p => [p.id,p]));
      for (const p of places()) {
        if (p.kind === "vocabulary" && !p.archived) terms.set(p.id,p);
        else terms.delete(p.id);
      }
      return [...terms.values()].map(p => ({id:p.id, term:p.name, definition:p.info,
        example:vocabularyExample(p), group:p.region, aliases:p.aliases}));
    },
    lakeReview: () => {
      const candidates = new Map(lakePlaces.map(p => [p.id,p]));
      for (const p of places()) {
        if (p.kind === "lake" && !p.archived) candidates.set(p.id,p);
        else candidates.delete(p.id);
      }
      const {lakeCutoffKm2:cutoff, lakeMinimumKm2:minimum} = settings();
      return {cutoff, minimum, lakes:[...candidates.values()].map(p => ({
        id:p.id,name:p.name,region:p.region,countries:lakeLocations[p.id] ?? [],area:areaKm2(p.geometry),
      }))};
    },
    health: () => {
      db.prepare("SELECT data FROM settings WHERE id=1").get();
      return {
        database: "ok",
        schemaVersion: db.prepare("PRAGMA user_version").get().user_version,
      };
    },
    db,
    place,
    places,
    cards,
    getCard,
    queue,
    question,
    previewOpening({startKey, shuffle}) {
      const parent = openingParent(startKey);
      return question({shuffle}, undefined, parent, true);
    },
    linkDevice,
    importDeviceReviews,
    offlinePack,
    syncOffline: input => tx(() => applyOfflineReview(input)),
    exchangeOffline,
    gradeDownloaded(mode, place, answer) { return evaluate({card:{mode}}, place, answer); },
    upcoming,
    pinOutlines,
    check,
    review,
    advance(token, rating, shuffle, offline = false) {
      if (typeof shuffle !== "string" || shuffle.length > 128) throw Error("Invalid shuffle key.");
      const saved = recordRating(token, rating);
      const queued = queue(shuffle);
      // Check prepared the next card, and the page shows it as soon as the rating
      // is sent. Choosing it as of the check keeps that card in place: a repeat
      // that came due since the check takes the slot after it. When nothing was
      // due at the check, the live queue chooses.
      const checkedAt = loadAttempt(token)?.checkedAt;
      const lined = checkedAt < +clock() && studyDay(new Date(checkedAt)) === queued.studyDay
        ? queue(shuffle, [], {now:new Date(checkedAt)}).next : undefined;
      const waiting = lined && [1, 3].includes(lined.state) && lined.due > checkedAt;
      const next = lined && !waiting ? {...queued, next:lined} : queued;
      return {...saved, ...(!saved.practice && {counts:queued.counts}), next: question({shuffle, offline}, next, token), stats: stats(queued)};
    },
    undo,
    stats,
    analytics: (filters) =>
      analytics(db, places(), cards(), filters, studyDay(clock())),
    studyLog: studyLog.list,
    exportData,
    restore,
    progressBackup,
    restoreProgress,
    settings,
    backup: (destination) => {
      if (!existsSync(destination))
        db.prepare("VACUUM INTO ?").run(destination);
      return destination;
    },
    setSettings: (patch) => {
      const s = validateSettings({ ...settings(), ...withCitySelection(patch) });
      tx(() => {
        installMapPacks(s);
        addOptionalCards(s.modes);
        db.prepare("UPDATE settings SET data=? WHERE id=1").run(encode(s));
      });
      return s;
    },
    createPlace: (p) => {
      if (p.id && db.prepare("SELECT id FROM places WHERE id=?").get(p.id))
        throw Error("Place ID already exists.");
      return putPlace(p);
    },
    updatePlace: (id, p) => putPlace({ ...p, id }, place(id)),
    updateCard: (id, p) => {
      const c = getCard(id);
      if (p.suspended !== undefined && typeof p.suspended !== "boolean")
        throw Error("Suspended must be true or false.");
      if (p.reset === true) {
        c.memory = createEmptyCard(clock());
      }
      if (p.due !== undefined) {
        if (c.memory.state === 0)
          throw Error("New cards do not have a review date.");
        if (!Number.isFinite(+new Date(p.due)))
          throw Error("Invalid due date.");
        c.memory.due = new Date(p.due);
      }
      c.suspended = p.suspended ?? c.suspended;
      c.version++;
      saveCard(c);
      return getCard(id);
    },
    history: () =>
      db
        .prepare(
          "SELECT r.id,card_id,place_id,at,day,grade,correct,is_new,duration_ms,undone,x.review_id IS NOT NULL AS offline_conflict FROM reviews r LEFT JOIN offline_review_conflicts x ON r.id=x.review_id ORDER BY at DESC,r.rowid DESC",
        )
        .all(),
  };
}
