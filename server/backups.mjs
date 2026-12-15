// Full backups of a collection, which the website exports and restores, and progress
// backups, which a phone writes and restores into a fresh install.
import {modes} from "./card-modes.mjs";
import {hydrate} from "./card-memory.mjs";
import capitalsAndFlags from "./capitals-and-flags.json" with {type:"json"};
import {optionalModes, subdivisionPacks, vocabularyModes, vocabularyPlaces} from "./catalog.mjs";
import {deviceProfileKey} from "./device-reviews.mjs";
import {validateGeometry} from "./geometry.mjs";
import {schemaVersion} from "./migrations.mjs";
import {validatePopulation} from "./population.mjs";
import {validateSettings} from "./settings.mjs";
import {studyDay} from "./study-day.mjs";
import {validateStudyLog} from "./study-log.mjs";

const parse = JSON.parse, encode = JSON.stringify;

// The collection passes the parts of its state that backups read and replace.
export function collectionBackups({db, clock, tx, settings, places, placeIndex, cards, scheduler, studyLog, continents, deserts, ranges, states, sections, repair,
    installMapPacks, addOptionalCards, installMissingPlaces, forgetCatalog, stagePlaces, settlePlaces, attempts}) {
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
      desertGame: deserts.backup(),
      rangeGame: ranges.backup(),
      stateGame: states.backup(),
      outlineGame: sections.outlineGame.backup(),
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
      forgetCatalog();
      const known = new Map(db.prepare("SELECT id,place_id FROM cards").all().map(c => [c.id, c.place_id]));
      const cardIds = new Set(known.keys()), placeIds = new Set(placeIndex().map(p => p.id));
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
      deserts.restore(data.desertGame ?? []);
      ranges.restore(data.rangeGame ?? []);
      states.restore(data.stateGame ?? []);
      sections.outlineGame.restore(data.outlineGame ?? []);
      return {cards:cards.length, reviews:reviews.length,
        leftOut:{cards:data.cards.length - cards.length, reviews:data.reviews.length - reviews.length}};
    });
    forgetCatalog();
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
        (Object.hasOwn(optionalModes,c.mode) && !capitalsAndFlags[c.place_id]?.[optionalModes[c.mode]]) ||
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
      for (const table of ["reviews", "cards"]) db.exec(`DELETE FROM ${table}`);
      stagePlaces(data.places);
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
      for (const r of data.reviews) insertReview(r, studyDay(new Date(r.at), restoredSettings.timeZone));
      db.prepare("UPDATE settings SET data=? WHERE id=1").run(
        encode(restoredSettings),
      );
      studyLog.restore(logData);
      for (const [name, section] of Object.entries(sections)) section.restore(data[name] ?? []);
      continents.restore(data.continentGame ?? [], ids);
      db.prepare("DELETE FROM meta WHERE key LIKE 'device-link/%'").run();
      for (const id of data.linkedDevices ?? []) db.prepare("INSERT INTO meta VALUES(?,?)").run(deviceProfileKey(id),"1");
      repair(data.schemaVersion ?? 0);
      settlePlaces();
      if (restoredSettings.modes.some(mode => vocabularyModes.includes(mode))) installMissingPlaces(vocabularyPlaces);
    });
    forgetCatalog();
    attempts.clear();
    return { restored: true, places: ids.size, cards: cids.size };
  }
  // Takes a page of the account's changes from the server (deviceChanges) into a phone that
  // studies the account on its own database. Ratings the phone lacks are added without an
  // attempt, so they never upload again. Each card takes the server's schedule unless it has
  // a rating on this phone that has not been uploaded yet: one after uploadedThrough, the
  // phone's upload cursor. The server settles that card when the upload arrives, and the
  // next pull brings its schedule. Settings and paused cards follow the server unless the
  // phone has changes of its own still to send (profileChanges).
  function applyAccountChanges({changes, uploadedThrough = 0, profileChanges = false}) {
    if (!changes || !Array.isArray(changes.reviews) || !Array.isArray(changes.cards) || !Array.isArray(changes.paused) ||
        !Array.isArray(changes.games) || !Number.isSafeInteger(uploadedThrough))
      throw Error("Invalid account changes.");
    const result = tx(() => {
      const waiting = new Set(db.prepare(`SELECT DISTINCT r.card_id FROM reviews r JOIN study_attempts a ON a.review_id=r.id
        WHERE r.rowid>?`).all(uploadedThrough).map(r => r.card_id));
      const known = new Map(db.prepare("SELECT id,place_id FROM cards").all().map(c => [c.id, c.place_id]));
      const cardIds = new Set(known.keys()), placeIds = new Set(placeIndex().map(p => p.id));
      const present = db.prepare("SELECT 1 FROM reviews WHERE id=?");
      let reviews = 0, cards = 0;
      for (const r of changes.reviews) {
        if (known.get(r?.card_id) !== r.place_id) continue;
        if (present.get(r.id)) {
          // The phone's own rating came back. The server may have kept another device's schedule.
          if (r.offline_conflict) db.prepare("INSERT OR IGNORE INTO offline_review_conflicts VALUES(?)").run(r.id);
          continue;
        }
        validateReview(r, cardIds, placeIds, () => {});
        insertReview(r, r.day);
        reviews++;
      }
      const setCard = db.prepare("UPDATE cards SET memory=?,due=?,state=?,reps=?,suspended=?,version=? WHERE id=?");
      for (const c of changes.cards) {
        if (!known.has(c?.id) || waiting.has(c.id)) continue;
        validateMemory(c.memory);
        if (!Number.isSafeInteger(c.version) || c.version < 0) throw Error("Invalid card version.");
        setCard.run(encode(c.memory), +new Date(c.memory.due), c.memory.state, c.memory.reps, c.suspended ? 1 : 0, c.version, c.id);
        cards++;
      }
      if (!profileChanges) {
        const s = validateSettings(changes.settings);
        if (encode(s) !== encode(validateSettings(settings()))) {
          db.prepare("UPDATE settings SET data=? WHERE id=1").run(encode(s));
          installMapPacks(s);
          addOptionalCards(s.modes);
        }
        const paused = new Set(changes.paused);
        for (const c of db.prepare("SELECT id,suspended FROM cards").all())
          if (!waiting.has(c.id) && !!c.suspended !== paused.has(c.id))
            db.prepare("UPDATE cards SET suspended=?,version=version+1 WHERE id=?").run(paused.has(c.id) ? 1 : 0, c.id);
      }
      // A round of a region this catalog lacks, or with countries it lacks, stays on the server.
      continents.takeAccount(changes.games);
      // Servers before the deserts and US states games send no rounds for them.
      if (changes.desertGame !== undefined) deserts.takeAccount(changes.desertGame);
      if (changes.stateGame !== undefined) states.takeAccount(changes.stateGame);
      // Servers before the mountain ranges game send no round for it.
      if (changes.rangeGame !== undefined) ranges.takeAccount(changes.rangeGame);
      return {reviews, cards};
    });
    forgetCatalog();
    return result;
  }
  return {exportData, progressBackup, restoreProgress, restore, applyAccountChanges};
}
