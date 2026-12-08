import {submittedAnswer} from "./answers.mjs";
import {sha256Hex} from "./digest.mjs";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function deviceProfileKey(id) {
  if (typeof id !== "string" || !uuid.test(id)) throw Error("Invalid device profile.");
  return "device-link/" + id;
}

// The device reads its journal in commit order, even when its wall clock changed.
export function deviceReviewPage(db, cursor) {
  if (!Number.isSafeInteger(cursor) || cursor < 0) throw Error("Invalid review cursor.");
  const rows = db.prepare(`SELECT r.rowid AS cursor,r.id,r.card_id,r.at,r.grade,r.day,
    a.id AS attempt,a.started_at,
    (SELECT p.id FROM reviews p WHERE p.card_id=r.card_id AND p.rowid<r.rowid AND p.undone=0
      ORDER BY p.rowid DESC LIMIT 1) AS parent
    FROM reviews r JOIN study_attempts a ON a.review_id=r.id
    WHERE r.rowid>? AND r.undone=0 ORDER BY r.rowid LIMIT 8`).all(cursor);
  const checks = db.prepare("SELECT at, response_ms, answer FROM study_checks WHERE attempt_id=? ORDER BY sequence");
  return {cursor:rows.at(-1)?.cursor ?? cursor, events:rows.map(r => ({
    id:r.id, cardId:r.card_id, at:r.at, day:r.day, started:r.started_at, grade:r.grade, parent:r.parent,
    checks:checks.all(r.attempt).map(c => ({at:c.at, elapsed:c.response_ms, answer:JSON.parse(c.answer)})),
  }))};
}

// A device review's time in milliseconds: an ISO timestamp in UTC, ending in "Z".
function utcTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT.*Z$/.test(value) || !Number.isFinite(Date.parse(value)))
    throw Error("Invalid device review time.");
  return Date.parse(value);
}

export function deviceEvent(event, now) {
  if (!event || !uuid.test(event.id) || typeof event.cardId !== "string" || !/^[\w-]{1,100}:[A-Za-z]+$/.test(event.cardId) ||
      !(event.parent === null || uuid.test(event.parent)) || ![1,2,3,4].includes(event.grade) ||
      !Array.isArray(event.checks) || !event.checks.length) throw Error("Invalid device review.");
  const end = utcTime(event.at), start = utcTime(event.started);
  // The phone's clock runs ahead. The same review succeeds once that time has passed.
  if (end > +now + 300000)
    throw Object.assign(Error("This review is dated in the future. Check the phone's date and time."), {status:409, retry:true});
  if (end < start || typeof event.day !== "string" ||
      !/^\d{4}-\d\d-\d\d$/.test(event.day) || !Number.isFinite(Date.parse(event.day)) ||
      Math.abs(Date.parse(event.day) - end) > 2 * 86400000) throw Error("Check the date and time of the device review.");
  let previous = start;
  const checks = event.checks.map(c => {
    const at = utcTime(c.at), a = c.answer;
    if (at < previous || at > end || !Number.isSafeInteger(c.elapsed) || c.elapsed < 0 || !a || typeof a !== "object")
      throw Error("Invalid device answer check.");
    previous = at;
    return {at:new Date(at).toISOString(), elapsed:c.elapsed, answer:submittedAnswer(a)};
  });
  const clean = {id:event.id,cardId:event.cardId,parent:event.parent,grade:event.grade,
    started:new Date(start).toISOString(),at:new Date(end).toISOString(),day:event.day,checks};
  return {...clean, receipt:sha256Hex(JSON.stringify(clean))};
}
