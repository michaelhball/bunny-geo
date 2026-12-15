import { isDeepStrictEqual } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createEmptyCard, fsrs } from "ts-fsrs";
import {errorReply} from "./errors.mjs";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { migrate, schemaVersion, repairs } from "./migrations.mjs";
import { createStudyLog } from "./study-log.mjs";
import { analytics } from "./analytics.mjs";
import {offlineTargetHash} from "./offline-answer.mjs";
import { studyDay, scheduleStudyDay } from "./study-day.mjs";

import { placeSpellingHint } from "./place-names.mjs";
import { continentGame } from "./continent-game.mjs";
import { desertGame, rangeGame } from "./place-game.mjs";
import { stateGame } from "./state-game.mjs";
import { outlineGame } from "./outline-game.mjs";
import { factReview } from "./fact-review.mjs";
import {areaKm2} from "./lake-area.mjs";
import lakeLocations from "./lake-locations.json" with {type:"json"};
import lakePlaces from "./lake-places.json" with {type:"json"};
import capitalsAndFlags from "./capitals-and-flags.json" with { type: "json" };
import {populationPlaces, populationFeedback} from "./population.mjs";
import {answerWords, deckOf, pluralName, questionWords} from "./card-modes.mjs";
import {checkAnswer} from "./answers.mjs";
import {catalogChanges, defaultCardModes, flagChoices, hasCountries, hasCountryOutline, optionalModes, packPlaces, placeRecord, placeShape, placeViews, subdivisionBounds,
  subdivisionKind, textOnly, vocabularyExample, vocabularyPlaces} from "./catalog.mjs";
import {attachCatalog} from "./catalog-file.mjs";
import {simplifiedGeometry, traceToleranceKm, withPinBounds} from "./geometry.mjs";
import {defaults, validateSettings, withCitySelection} from "./settings.mjs";
import {collectionBackups} from "./backups.mjs";
import {outlineShape} from "./outline-shape.mjs";
import {collectionSync} from "./offline-sync.mjs";
import {studyQueue} from "./queue.mjs";
import {hydrate} from "./card-memory.mjs";

const parse = JSON.parse,
  encode = JSON.stringify;
const withQuestionWords = card => ({...card, ...questionWords(card)});
// Whether two stored places are the same place. The archived column overrides a place's own archived field.
const withoutArchived = text => { const {archived, ...place} = parse(text); return place; };
const samePlace = (a, b) => a === b || isDeepStrictEqual(withoutArchived(a), withoutArchived(b));
// A stored place with the catalog changes made since its copy was taken. catalog is the
// catalog's place, whose map a copy with the old map takes.
function withCatalogChanges(id, text, catalog) {
  const changes = catalogChanges.filter(change => change.id === id);
  if (!changes.length) return text;
  const place = parse(text);
  for (const {field, before, after, shape, fields} of changes) {
    if (!shape) {
      if (isDeepStrictEqual(place[field], before)) place[field] = after;
      continue;
    }
    if (placeShape(place) !== shape) continue;
    const current = parse(catalog);
    for (const key of ["geometry", "center", ...fields]) {
      if (Object.hasOwn(current, key)) place[key] = current[key];
      else delete place[key];
    }
  }
  return encode(place);
}
// A new collection starts with the places in seed, or with the catalog's default places when
// seed is "catalog".
export function createStore(filename, seed = [], clock = () => new Date()) {
  if (filename !== ":memory:")
    mkdirSync(path.dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;",
  );
  attachCatalog(db);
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
  for (const sql of placeViews) db.exec(sql);
  const missing = db.prepare(`SELECT count(*) AS n FROM main.account_places a WHERE a.data IS NULL
    AND NOT EXISTS (SELECT 1 FROM catalog.places c WHERE c.id = a.id)`).get().n;
  if (missing) throw Error(`The place catalog lacks ${missing} places this collection studies. Use a newer app version.`);
  db.prepare("INSERT OR IGNORE INTO settings VALUES(1,?)").run(
    encode(defaults),
  );
  db.prepare("INSERT OR IGNORE INTO meta VALUES('study_shuffle_seed',?)").run(
    randomUUID(),
  );
  const shuffleSeed = db
    .prepare("SELECT value FROM meta WHERE key='study_shuffle_seed'")
    .get().value;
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
  // The account's time zone, in which each study day starts at 4am, or "" for the server's own.
  const zone = () => settings().timeZone;
  const scheduler = () =>
    fsrs({
      request_retention: settings().retention,
      enable_fuzz: false,
      enable_short_term: true,
      learning_steps: ["1m", "10m"],
      relearning_steps: ["10m"],
    });
  let placeCache, indexCache, summaryCache, lakeAreaCache;
  const placeRows = new Map();
  const forgetPlaces = () => {
    placeCache = indexCache = summaryCache = lakeAreaCache = undefined;
    placeRows.clear();
  };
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
  // The fields the queue, the totals and the overview read from each place. SQLite reads them
  // without the outlines, which the first study screen after opening the collection never needs.
  const placeIndex = () =>
    (indexCache ??= db.prepare("SELECT id, archived, kind, region, countryCode, polygon FROM place_index").all()
      .map(r => ({id:r.id, archived:!!r.archived, kind:r.kind, region:r.region, countryCode:r.countryCode,
        outline:hasCountryOutline({kind:r.kind, geometry:{type:r.polygon ? "Polygon" : null}})})));
  // Every place without its outline, for reports. SQLite drops the outlines before parsing.
  const placeSummaries = () =>
    placeCache ?? (summaryCache ??= db.prepare("SELECT json_remove(data,'$.geometry') AS data, archived FROM places").all()
      .map(row => ({...parse(row.data), archived:!!row.archived})));
  // Each lake's area in square kilometres, read once and only when a lake size setting needs it.
  const lakeArea = id => (lakeAreaCache ??= new Map(db.prepare(`SELECT id, json_extract(data,'$.geometry') AS geometry
      FROM places WHERE json_extract(data,'$.kind')='lake'`).all().map(r => [r.id, areaKm2(parse(r.geometry))]))).get(id);
  // Whether the settings study a place, given its placeIndex entry, and under which place type.
  function selectedKind(p, s) {
    if (p.archived) return null;
    if (p.kind === "population") return s.activeDeck === "populations" ? p.kind : null;
    if (p.kind === "vocabulary") return s.activeDeck === "vocabulary" ? p.kind : null;
    if (s.regions.length && !s.regions.includes(p.region)) return null;
    if (s.activeDeck === "outlines") return p.outline ? p.kind : null;
    if (s.activeDeck === "flags" || s.activeDeck === "capitals") return p.kind;
    if (p.kind === "city") return s.cityCountries.includes(p.countryCode) ? p.kind : null;
    if (p.kind === "territory" && s.kinds.includes(subdivisionKind(p))) return subdivisionKind(p);
    let kind = p.kind;
    if (kind === "lake" && (s.lakeMinimumKm2 > 0 || s.lakeCutoffKm2 > 0)) {
      const area = lakeArea(p.id);
      if (area < s.lakeMinimumKm2) return null;
      if (area < s.lakeCutoffKm2) kind = "smallLake";
    }
    return s.kinds.includes(kind) ? kind : null;
  }
  // Every mapped place, and whether the current settings study it.
  function placeStudyStatus() {
    const s = settings();
    const eligible = new Set(cards().filter(c => !c.suspended && s.modes.includes(c.mode) &&
      deckOf(c.mode) === s.activeDeck).map(c => c.place_id));
    const index = new Map(placeIndex().map(p => [p.id, p]));
    return places().filter(p => !p.archived && !textOnly(p.kind)).map(p => ({
      id:p.id, name:p.name, studying:eligible.has(p.id) && selectedKind(index.get(p.id),s) !== null,
    }));
  }
  // One place: from the parsed places when they are in memory, or else from its own row.
  const place = (id) => {
    let p = placeCache?.find((p) => p.id === id) ?? placeRows.get(id);
    if (!p && !placeCache) {
      const row = db.prepare("SELECT data, archived FROM places WHERE id=?").get(id);
      if (row) placeRows.set(id, p = {...parse(row.data), archived:!!row.archived});
    }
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
  // Stores a place as a reference to the catalog when the catalog holds it unchanged, and
  // otherwise as the collection's own copy.
  function storePlace(p, archived) {
    const c = db.prepare("SELECT data, archived, shape FROM catalog.places WHERE id=?").get(p.id);
    const own = !c || c.archived !== archived || !samePlace(encode(p), c.data);
    db.prepare(`INSERT INTO account_places(id,data,archived,shape) VALUES(?,?,?,?) ON CONFLICT(id)
      DO UPDATE SET data=excluded.data, archived=excluded.archived, shape=excluded.shape`)
      .run(p.id, own ? encode(p) : null, own ? archived : null, own ? null : c.shape);
  }
  // Drops the collection's copies of places that the catalog holds unchanged. SQLite compares
  // the texts first, so only copies whose text differs are parsed.
  function adoptCatalogPlaces() {
    db.exec(`UPDATE account_places SET data=NULL, archived=NULL,
        shape=(SELECT c.shape FROM catalog.places c WHERE c.id=account_places.id)
      WHERE data IS NOT NULL AND EXISTS (SELECT 1 FROM catalog.places c WHERE c.id=account_places.id
        AND c.archived=account_places.archived
        AND json_remove(c.data,'$.archived')=json_remove(account_places.data,'$.archived'))`);
    const rest = db.prepare(`SELECT a.id, a.data, a.archived, c.data AS catalog, c.archived AS catalogArchived, c.shape
      FROM main.account_places a JOIN catalog.places c ON c.id=a.id WHERE a.data IS NOT NULL`).all();
    const adopt = db.prepare("UPDATE account_places SET data=NULL, archived=NULL, shape=? WHERE id=?");
    for (const r of rest) {
      if (r.archived !== r.catalogArchived || !samePlace(withCatalogChanges(r.id, r.data, r.catalog), r.catalog)) continue;
      adopt.run(r.shape, r.id);
      // A copy that takes a changed outline gives its cards a new version, as a catalog outline change does.
      if (placeShape(parse(r.data)) !== r.shape) db.prepare("UPDATE cards SET version=version+1 WHERE place_id=?").run(r.id);
    }
  }
  function putPlace(input, existing) {
    const p = placeRecord(input, existing);
    tx(() => {
      storePlace(p, p.archived ? 1 : 0);
      const placeModes = [...defaultCardModes(p.kind)];
      if (hasCountryOutline(p) && settings().modes.includes("outline")) placeModes.push("outline");
      if (hasCountries(p) && settings().modes.includes("countries")) placeModes.push("countries");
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
    forgetPlaces();
    return { ...p, archived: !!p.archived };
  }
  if (db.prepare("SELECT 1 FROM meta WHERE key='catalog_pending'").get()) {
    tx(() => {
      adoptCatalogPlaces();
      db.exec("DELETE FROM meta WHERE key='catalog_pending'");
    });
    // SQLite keeps the space the places took until the file is rebuilt.
    db.exec("VACUUM");
  }
  // A catalog place whose map changed gives its cards a new version, so that clients
  // fetch the new outline instead of a cached one.
  const reshaped = db.prepare(`SELECT a.id, c.shape FROM main.account_places a JOIN catalog.places c ON c.id=a.id
    WHERE a.data IS NULL AND a.shape IS NOT c.shape`).all();
  if (reshaped.length) tx(() => {
    for (const {id, shape} of reshaped) {
      db.prepare("UPDATE cards SET version=version+1 WHERE place_id=?").run(id);
      db.prepare("UPDATE account_places SET shape=? WHERE id=?").run(shape, id);
    }
  });
  if (!db.prepare("SELECT value FROM meta WHERE key='seeded'").get()) {
    if (seed === "catalog")
      seed = db.prepare("SELECT data FROM catalog.places WHERE seed=1 ORDER BY rowid").all().map(r => parse(r.data));
    for (const p of seed)
      if (!db.prepare("SELECT id FROM places WHERE id=?").get(p.id))
        putPlace(p);
    db.prepare("INSERT INTO meta VALUES('seeded','1')").run();
  }
  function addOptionalCards(enabled) {
    const insert = db.prepare("INSERT OR IGNORE INTO cards(id,place_id,mode,memory,due,state) VALUES(?,?,?,?,?,0)");
    for (const mode of enabled.filter(m => m === "outline" || m === "countries" || Object.hasOwn(optionalModes, m))) {
      for (const p of places()) {
        if (mode === "outline" ? !hasCountryOutline(p) : mode === "countries" ? !hasCountries(p)
          : !capitalsAndFlags[p.id]?.[optionalModes[mode]]) continue;
        const memory = createEmptyCard(clock());
        insert.run(p.id + ":" + mode, p.id, mode, encode(memory), +memory.due);
      }
    }
  }
  // The countries a countries card offers to tap: every one with land in the card's map frame,
  // which is the place's box with a margin, and every one the answer names. Countries too small
  // to tap at the frame's scale stay out, and outlines are simplified to that scale. A place in a
  // single country, or one whose frame holds no country outside the answer, asks on the whole
  // world with every country, so the map does not give the answer away.
  const boxes = new WeakMap();
  const nesting = {LineString:0, Polygon:1, MultiLineString:1, MultiPolygon:2};
  const points = geometry => geometry.coordinates.flat(nesting[geometry.type]);
  function box(geometry) {
    if (!boxes.has(geometry)) {
      const xs = points(geometry).map(([x]) => x), ys = points(geometry).map(([, y]) => y);
      boxes.set(geometry, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    }
    return boxes.get(geometry);
  }
  // Degrees an outline may move on the whole-world map: about 20 km, which keeps a country's
  // shape when the player zooms in to tap it.
  const worldTolerance = 0.2;
  function countryChoices(p) {
    const [west, south, east, north] = box(p.geometry);
    // The frame shows at least 30° of longitude and 20° of latitude, so a small desert's
    // neighbours show as well.
    const margin = Math.max(2, 0.12 * Math.max(east - west, north - south));
    const widen = Math.max(0, (30 - (east - west + 2 * margin)) / 2), heighten = Math.max(0, (20 - (north - south + 2 * margin)) / 2);
    const frame = [west - margin - widen, Math.max(-85, south - margin - heighten),
      east + margin + widen, Math.min(85, north + margin + heighten)];
    const tolerance = (frame[2] - frame[0]) / 600;
    const inFrame = ([x, y]) => x >= frame[0] && x <= frame[2] && y >= frame[1] && y <= frame[3];
    const named = new Set([...p.countries, ...(p.acceptedCountries ?? [])]);
    const countries = places().filter(c => c.kind === "country" && !c.archived && ["Polygon", "MultiPolygon"].includes(c.geometry?.type));
    const choices = countries.filter(c => named.has(c.id) || (() => {
      const [w, s, e, n] = box(c.geometry);
      return Math.max(e - w, n - s) > 20 * tolerance &&
        w <= frame[2] && e >= frame[0] && s <= frame[3] && n >= frame[1] && points(c.geometry).some(inFrame);
    })());
    const offer = (bounds, list, step, within) => ({mapBounds:bounds, countryChoices:list.map(({id, name, center, geometry}) =>
      ({id, name, center, geometry:simplifiedGeometry(geometry, step, within)}))});
    if (p.countries.length <= 1 || choices.every(c => named.has(c.id))) return offer([-180, -85, 180, 85], countries, worldTolerance);
    // Pieces of a country more than a frame's width or height away, such as Alaska, stay out.
    const width = frame[2] - frame[0], height = frame[3] - frame[1];
    return offer(frame, choices, tolerance, [frame[0] - width, frame[1] - height, frame[2] + width, frame[3] + height]);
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
  const {queueInputs, queue} = studyQueue({db, clock, settings, placeIndex, selectedKind, getCard, timeZone:() => zone() || timeZone(), shuffleSeed});
  // With siblings buried, the queue holds back the other cards of each place studied today until
  // the next study day. Gives those places, the cards studied today, which it does not hold back,
  // and the next study day, or null when siblings are not buried.
  function heldSiblings() {
    const {s, end, activity} = queueInputs(clock());
    if (!s.burySiblings) return null;
    const today = activity.filter(row => !row.conflict);
    return {places:new Set(today.map(row => row.place_id)), cards:new Set(today.map(row => row.card_id)), next:studyDay(end, s.timeZone)};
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
      card: withQuestionWords({
        id: card.id,
        mode: card.mode,
        state: card.state,
        version: card.version,
        kind: studyPlace.kind,
        ...(studyPlace.kind === subdivision && {mapBounds:(p.id === "alaska" || p.id === "hawaii") ? subdivisionBounds[p.id] : subdivisionBounds[subdivision]}),
        name: ["locate", "capital", "flag", "define", "population", "countries"].includes(card.mode) ? p.name : null,
        ...(card.mode === "countries" && countryChoices(p)),
        ...(card.mode === "population" && {country:p.region, year:p.population.year, area:p.population.area}),
        ...(card.mode === "term" && {definition:p.info, example:vocabularyExample(p, true)}),
        ...(card.mode === "define" && {definitions:definitionChoices(p, token), example:vocabularyExample(p)}),
        ...(card.mode === "fromCapital" && { capital: capitalsAndFlags[p.id].capital, hint: capitalsAndFlags[p.id].capital_hint }),
        ...(card.mode === "fromFlag" && { flag: capitalsAndFlags[p.id].flag }),
        ...(card.mode === "flag" && { choices: flagChoices(p.id, token) }),
        // Android 0.0.23 and older draw an outline card from its geometry.
        geometry: ["identify", "outline"].includes(card.mode) ? p.geometry : null,
        ...(card.mode === "outline" && {outline:outlineShape(p.geometry)}),
        center: card.mode === "identify" ? p.center : null,
        approximate: p.approximate,
        trace: card.mode === "locate" && (p.geometry.type === "MultiLineString" || Boolean(p.crest)),
        // A traced river counts within this many km of the river.
        ...(card.mode === "locate" && p.geometry.type === "MultiLineString" && {traceToleranceKm:traceToleranceKm(p.geometry)}),
        // A pin counts within this many km of the place's centre, for a large desert.
        ...(card.mode === "locate" && p.pinRadiusKm && {pinRadiusKm:p.pinRadiusKm}),
        small: p.small,
      }),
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
      result.message = `Close spelling. Your answer was “${answer.text.trim()}”.`;
    }
    if (a.card.mode === "population") result.population = populationFeedback(p, places());
    // A countries card's message says first what went wrong: the countries missed, then the
    // tapped countries the place is not in. It ends with all the place's countries.
    if (a.card.mode === "countries" && (result.countries || result.revealed)) {
      const names = (ids, word = "and") => {
        const list = ids.map(id => { try { return place(id).name; } catch { return id; } });
        return list.length < 3 ? list.join(` ${word} `) : list.slice(0, -1).join(", ") + `, ${word} ` + list.at(-1);
      };
      const plural = pluralName(p.name), river = p.kind === "river";
      const verb = river ? "flows through" : plural ? "lie in" : "lies in";
      const not = river ? "does not flow through" : plural ? "are not in" : "is not in";
      const answer = `the ${p.name} ${verb} ${names(p.countries)}.`, sentence = "T" + answer.slice(1);
      const {missing = [], extra = []} = result.countries ?? {};
      result.message = result.revealed ? sentence
        : result.correct ? `That’s right: ${answer}`
        : [missing.length && `You missed ${names(missing)}.`, extra.length && `The ${p.name} ${not} ${names(extra, "or")}.`, sentence]
          .filter(Boolean).join(" ");
    }
    if (a.card.mode === "locate" && result.correct === false && answer.point && !p.pinRadiusKm) {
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
      ...answerWords(a.card.mode, p, capitalsAndFlags[p.id], a.result.population),
      // Android 0.0.23 and older read the capital and flag answer from "facts".
      ...(Object.hasOwn(optionalModes, a.card.mode) && { facts: capitalsAndFlags[p.id] }),
      ...(p.kind === "vocabulary" && {example:vocabularyExample(p)}),
      place: reuseGeometry ? {...p, geometry:undefined} : p,
      intervals:ratingIntervals(a.card, now),
    };
  }
  function ratingIntervals(card, now) {
    const next = scheduler().repeat(hydrate(card.memory), now);
    return [1, 2, 3, 4].map((r) => {
      const card = scheduleStudyDay(next[r].card, now, zone());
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
    `).all(studyDay(clock(), config.timeZone)).filter(r => deckOf(r.card_id.split(":").at(-1)) === config.activeDeck).length;
    if (current.state === 2 && dailyReviewCount() >= config.reviewsPerDay)
      throw Error("Daily review limit reached. Raise it in Settings or continue after 4am.");
    const now = clock();
    tx(() => writeRating(token, current, grade, a.result, now, +now - a.started, false));
    a.saved = { card: getCard(current.id) };
    return a.saved;
  }
  // Called in the same transaction as the first check/receipt for offline ratings.
  function writeRating(token, current, grade, result, at, duration, conflict, reviewId = randomUUID(), day = studyDay(at, zone())) {
    let after = current;
    if (!conflict) {
      const scheduled = scheduleStudyDay(scheduler().next(hydrate(current.memory), at, grade).card, at, zone());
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
          "SELECT day,count,recalled,introduced FROM review_days ORDER BY day DESC",
        )
        .all(),
      today = history.find((d) => d.day === studyDay(clock(), zone()));
    return {
      places: placeIndex().filter(p => !p.archived).length,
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
  // The deserts, mountain ranges, and US states games keep one round each, which backups carry
  // as sections.
  const deserts = sections.desertGame = desertGame(db, tx);
  const ranges = sections.rangeGame = rangeGame(db, tx);
  const states = sections.stateGame = stateGame(db, tx);
  // The country outlines game is on the website only, so phones do not sync it.
  const outlines = sections.outlineGame = outlineGame(db, tx, places, checkAnswer);
  const {offlinePack, applyOfflineReview, exchangeOffline, linkDevice, importDeviceReviews, deviceChanges} = collectionSync({db, clock, tx, settle, settings, place,
    places, getCard, queueInputs, queue, question, ratingIntervals, writeRating, stats, studyLog, continents, deserts, ranges, states, installMapPacks,
    addOptionalCards});
  const forgetCatalog = forgetPlaces;
  // A restore stages the backup's places in a temporary places table, where the repairs for
  // older backups expect them, and keeps them as the collection's own copies meanwhile.
  function stagePlaces(entries) {
    db.exec("DELETE FROM main.account_places");
    db.exec("DROP VIEW temp.places");
    db.exec("CREATE TEMP TABLE places (id TEXT PRIMARY KEY, data TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)");
    const stage = db.prepare("INSERT INTO temp.places VALUES(?,?,?)");
    const own = db.prepare("INSERT INTO main.account_places(id,data,archived) VALUES(?,?,?)");
    for (const p of entries) {
      stage.run(p.id, encode(p), p.archived ? 1 : 0);
      own.run(p.id, encode(p), p.archived ? 1 : 0);
    }
  }
  // Takes the repaired places back from the temporary table, and keeps a copy only of places
  // that differ from the catalog.
  function settlePlaces() {
    db.exec(`UPDATE main.account_places SET data=(SELECT t.data FROM temp.places t WHERE t.id=account_places.id),
      archived=(SELECT t.archived FROM temp.places t WHERE t.id=account_places.id)`);
    db.exec("DROP TABLE temp.places");
    db.exec(placeViews[0]);
    adoptCatalogPlaces();
    forgetPlaces();
  }
  const {exportData, progressBackup, restoreProgress, restore, applyAccountChanges} = collectionBackups({db, clock, tx, settings, places, placeIndex, cards,
    scheduler, studyLog, continents, deserts, ranges, states, sections, repair, installMapPacks, addOptionalCards, installMissingPlaces, forgetCatalog,
    stagePlaces, settlePlaces, attempts});
  function installMapPacks(s) {
    installMissingPlaces(packPlaces(s));
  }
  function installMissingPlaces(entries) {
    const installed = db.prepare("SELECT id FROM main.account_places WHERE id=?");
    for (const p of entries) {
      if (installed.get(p.id)) continue;
      storePlace(p, 0);
      const countries = hasCountries(p) && settings().modes.includes("countries");
      for (const mode of [...defaultCardModes(p.kind), ...(countries ? ["countries"] : [])]) {
        const memory = createEmptyCard(clock());
        db.prepare("INSERT INTO cards(id,place_id,mode,memory,due,state) VALUES(?,?,?,?,?,0)")
          .run(p.id+":"+mode,p.id,mode,encode(memory),+memory.due);
      }
      forgetPlaces();
    }
  }
  tx(() => installMapPacks(settings()));
  return {
    continents,
    deserts,
    ranges,
    states,
    outlines,
    transaction: tx,
    placeStudyStatus,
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
    placeIndex,
    cards,
    getCard,
    heldSiblings,
    queue,
    question,
    previewOpening({startKey, shuffle}) {
      const parent = openingParent(startKey);
      return question({shuffle}, undefined, parent, true);
    },
    linkDevice,
    importDeviceReviews,
    deviceChanges,
    applyAccountChanges,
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
      const lined = checkedAt < +clock() && studyDay(new Date(checkedAt), zone()) === queued.studyDay
        ? queue(shuffle, [], {now:new Date(checkedAt)}).next : undefined;
      const waiting = lined && [1, 3].includes(lined.state) && lined.due > checkedAt;
      const next = lined && !waiting ? {...queued, next:lined} : queued;
      return {...saved, ...(!saved.practice && {counts:queued.counts}), next: question({shuffle, offline}, next, token), stats: stats(queued)};
    },
    undo,
    stats,
    analytics: (filters) =>
      analytics(db, placeSummaries(), cards(), filters, studyDay(clock(), zone())),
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
