// The study queue: which card comes next, and today's counts. Learning cards whose step has
// passed come first, and new cards are spread through the due reviews. New cards follow a
// shuffle that stays the same all study day; due reviews follow the session's shuffle when it
// has one.
import {createHash} from "node:crypto";
import {deckOf} from "./card-modes.mjs";
import {nextStudyDay, studyDay} from "./study-day.mjs";

// The collection passes the parts of its state the queue reads. placeIndex lists each place's
// kind and region without its outline. shuffleSeed is the collection's own random seed for the
// daily shuffle.
export function studyQueue({db, clock, settings, placeIndex, selectedKind, getCard, timeZone, shuffleSeed}) {
  let shuffleDay,
    shuffleRanks = new Map(),
    sessionShuffle,
    sessionRanks = new Map();
  function shuffleRank(id, day) {
    if (shuffleDay !== day) {
      shuffleDay = day;
      shuffleRanks.clear();
      sessionRanks.clear();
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
  // A due card's place in the session's shuffle. Only the latest session's ranks are kept.
  function sessionRank(id, day, shuffle) {
    const daily = shuffleRank(id, day);
    if (sessionShuffle !== shuffle) {
      sessionShuffle = shuffle;
      sessionRanks.clear();
    }
    if (!sessionRanks.has(id))
      sessionRanks.set(id, createHash("sha256").update(shuffle + ":" + daily).digest("hex"));
    return sessionRanks.get(id);
  }
  function queueInputs(now) {
    const s = settings(),
      day = studyDay(now, s.timeZone),
      end = nextStudyDay(now, s.timeZone);
    const activity = db
        .prepare(
          "SELECT r.card_id,r.place_id,r.is_new,c.mode,json_extract(r.before_card,'$.state') AS previous_state, x.review_id AS conflict FROM reviews r LEFT JOIN offline_review_conflicts x ON r.id=x.review_id LEFT JOIN cards c ON c.id=r.card_id WHERE r.day=? AND r.undone=0 ORDER BY r.at,r.rowid",
        )
        .all(day).filter(r => deckOf(r.card_id.split(":").at(-1)) === s.activeDeck);
    const kinds = new Map(placeIndex().map(p => [p.id, selectedKind(p, s)]));
    const modes = s.modes.filter(mode => deckOf(mode) === s.activeDeck);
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
      if (deckOf(card.mode) === s.activeDeck)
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
      if (!byKind.has(kind)) byKind.set(kind, {kind, cards:0, unseen:0, learning:0, review:0});
      const group = byKind.get(kind);
      group.cards++;
      if (card.state === 0) group.unseen++;
      else if (card.state === 2) group.review++;
      else group.learning++;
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
    const due = (reviewRemaining ? review : [])
      .map(card => ({
        card,
        rank: shuffle ? sessionRank(card.id, day, shuffle) : shuffleRank(card.id, day),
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
    // A learning or relearning card whose step has passed comes first, the one waiting longest,
    // unless it is the place just studied and another card is waiting too.
    const nextLearning = learning.find((c) => c.place_id !== today.at(-1)?.place_id) || learning[0];
    // New cards are spread through the due reviews so that both run out together: a new card
    // comes once the reviews since the last new card reach reviews left divided by new cards left.
    const newLeft = Math.min(remaining, newCount),
      reviewsLeft = Math.min(review.length, reviewRemaining);
    // Tomorrow's reviews once today's are done: every review card due by the end of tomorrow,
    // without the ones today still takes. With siblings buried, a day takes one card of a place.
    // Cards rated later today can come back tomorrow and add to it.
    const takenToday = new Set(), takenPlaces = new Set();
    for (const card of review) {
      if (takenToday.size >= reviewRemaining) break;
      if (s.burySiblings && takenPlaces.has(card.place_id)) continue;
      takenToday.add(card.id);
      takenPlaces.add(card.place_id);
    }
    const tomorrowEnd = nextStudyDay(end, s.timeZone),
      dueTomorrow = pool.filter(c => c.state === 2 && c.due < +tomorrowEnd && !takenToday.has(c.id));
    const reviewsTomorrow = Math.min(s.reviewsPerDay,
      s.burySiblings ? new Set(dueTomorrow.map(c => c.place_id)).size : dueTomorrow.length);
    let sinceNew = 0;
    for (let i = today.length - 1; i >= 0 && !today[i].is_new; i--)
      if (today[i].previous_state === 2) sinceNew++;
    const newTurn = nextNew && (!nextDue || sinceNew * newLeft >= reviewsLeft);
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
      nextLearning || (newTurn ? nextNew : nextDue) || mixedDirection(early, true);
    return {
      next: next && getCard(next.id),
      ...(heldCandidates && {eligibleHeld:new Set([fresh,learning,due,early].flatMap(list => list.filter(c => heldCandidates.has(c.id)).map(c => c.id)))}),
      ...(candidate && {eligible:[fresh, learning, due, early].some(list => list.some(c => c.id === candidate))}),
      studyPool: {
        places: new Set(pool.map(c => c.place_id)).size,
        cards: pool.length,
        unseen: groups.reduce((count, group) => count + group.unseen, 0),
        learning: groups.reduce((count, group) => count + group.learning, 0),
        review: groups.reduce((count, group) => count + group.review, 0),
        byKind: groups,
      },
      studyDay: day,
      nextDayAt: end.toISOString(),
      timeZone: timeZone(),
      counts: {
        new: newLeft,
        review: reviewsLeft,
        learning: learning.length + early.length,
      },
      reviewsTomorrow,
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
  return {queueInputs, queue};
}
