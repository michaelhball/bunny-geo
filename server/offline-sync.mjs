// Questions a phone downloads to answer offline, the ratings it uploads for them, and the
// reviews a linked phone studied with its own engine.
import {isDeepStrictEqual} from "node:util";
import {checkAnswer} from "./answers.mjs";
import {answerWords} from "./card-modes.mjs";
import capitalsAndFlags from "./capitals-and-flags.json" with {type:"json"};
import {optionalModes, subdivisionPacks, vocabularyExample} from "./catalog.mjs";
import cities from "./cities.json" with {type:"json"};
import {deviceEvent, deviceProfileKey} from "./device-reviews.mjs";
import lakePlaces from "./lake-places.json" with {type:"json"};
import {offlineEvent, offlineTargetHash} from "./offline-answer.mjs";
import physicalPlaces from "./physical-places.json" with {type:"json"};
import {populationFeedback} from "./population.mjs";
import {defaults, validateSettings} from "./settings.mjs";
import {nextStudyDay, studyDay} from "./study-day.mjs";

const parse = JSON.parse, encode = JSON.stringify;

// Ratings per page of changes sent to a phone.
const changePage = 500;

// The collection passes the parts of its state and the study steps that syncing uses.
export function collectionSync({db, clock, tx, settle, settings, place, places, getCard, queueInputs, queue, question,
    ratingIntervals, writeRating, stats, studyLog, continents, deserts, ranges, states, installMapPacks, addOptionalCards}) {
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
      return {questions, studyDay:studyDay(now, settings().timeZone), nextDayAt:nextStudyDay(now, settings().timeZone).toISOString()};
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
        const population = q.next.mode === "population" ? populationFeedback(p, places()) : undefined;
        prompt.feedback = {intervals:ratingIntervals(q.next, now),
          ...answerWords(q.next.mode, p, capitalsAndFlags[p.id], population),
          ...(p.kind === "vocabulary" && {example:vocabularyExample(p)}),
          // Android 0.0.23 and older read the capital and flag answer from "facts".
          ...(Object.hasOwn(optionalModes, q.next.mode) && {facts:capitalsAndFlags[p.id]}),
          ...(population && {population})};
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
      if (mode === "outline" || mode === "countries" || Object.hasOwn(optionalModes,mode)) addOptionalCards([mode]);
    }
    return getCard(id);
  }
  function linkDevice({profile, settings:preferences, games = [], paused = [], desertGame = [], rangeGame = [], stateGame = []}) {
    const key = deviceProfileKey(profile);
    return tx(() => {
      if (db.prepare("SELECT 1 FROM meta WHERE key=?").get(key)) return {profile};
      // The account's time zone comes from the devices that report one, and its introduction
      // progress ("seen") from the website, so neither makes the account count as changed nor gets
      // replaced by the phone's settings.
      const {timeZone, seen, ...current} = settings(), {timeZone:unset, seen:none, ...untouched} = defaults;
      if (!db.prepare("SELECT 1 FROM reviews LIMIT 1").get() && isDeepStrictEqual(current, untouched)) {
        const s = validateSettings({...preferences, timeZone, seen});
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
      deserts.mergeSolved(desertGame);
      ranges.mergeSolved(rangeGame);
      states.mergeSolved(stateGame);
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
  // What a phone that studies this account on its own database lacks: every rating after
  // the phone's last pull, oldest first, in pages, with the schedule of each card those
  // ratings touched, and the paused cards, settings and games as they are now. The phone's
  // game rounds join the account's first. Phones before the deserts, mountain ranges, and US
  // states games send no rounds for them and ignore the account's.
  function deviceChanges({profile, since = 0, games = [], desertGame = [], rangeGame = [], stateGame = []}) {
    const key = deviceProfileKey(profile);
    if (!Number.isSafeInteger(since) || since < 0) throw Error("Invalid change cursor.");
    return tx(() => {
      if (!db.prepare("SELECT 1 FROM meta WHERE key=?").get(key)) throw Error("Link the device profile first.");
      continents.mergeDevice(games);
      deserts.mergeDevice(desertGame);
      ranges.mergeDevice(rangeGame);
      states.mergeDevice(stateGame);
      const rows = db.prepare(`SELECT r.rowid AS sequence, r.*, x.review_id IS NOT NULL AS offline_conflict
        FROM reviews r LEFT JOIN offline_review_conflicts x ON r.id=x.review_id
        WHERE r.rowid>? ORDER BY r.rowid LIMIT ?`).all(since, changePage);
      const card = db.prepare("SELECT id,memory,suspended,version FROM cards WHERE id=?");
      const cards = [...new Set(rows.map(r => r.card_id))].map(id => card.get(id)).filter(Boolean)
        .map(c => ({id:c.id, memory:parse(c.memory), suspended:!!c.suspended, version:c.version}));
      return {
        cursor:rows.at(-1)?.sequence ?? since, more:rows.length === changePage,
        reviews:rows.map(({sequence, ...review}) => review), cards,
        paused:db.prepare("SELECT id FROM cards WHERE suspended=1 ORDER BY id").all().map(c => c.id),
        settings:settings(), games:continents.backup(), desertGame:deserts.backup(), rangeGame:ranges.backup(),
        stateGame:states.backup(),
      };
    });
  }
  return {offlinePack, applyOfflineReview, exchangeOffline, linkDevice, importDeviceReviews, deviceChanges};
}
