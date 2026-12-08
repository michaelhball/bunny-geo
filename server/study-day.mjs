export const dayStartHour = 4;

// A study day starts at 04:00 in the account's time zone (an IANA name such as
// "Europe/Berlin"). Without a zone, or where the engine has no Intl, as in the phone engine,
// the day follows this process's local time, which on a phone is the device's zone.
const zoned = zone => !!zone && typeof Intl !== "undefined";

/** Whether zone names a time zone this engine knows. An engine without Intl accepts any name. */
export function validTimeZone(zone) {
  if (typeof zone !== "string" || zone.length > 64) return false;
  if (zone === "" || typeof Intl === "undefined") return true;
  try { new Intl.DateTimeFormat("en-US", {timeZone:zone}); return true; } catch { return false; }
}

const formatters = new Map();
// The calendar date and clock time that a wall clock in zone shows at date.
function wallClock(date, zone) {
  let format = formatters.get(zone);
  if (!format) formatters.set(zone, format = new Intl.DateTimeFormat("en-US", {timeZone:zone, hourCycle:"h23",
    year:"numeric", month:"numeric", day:"numeric", hour:"numeric", minute:"numeric", second:"numeric"}));
  const parts = Object.fromEntries(format.formatToParts(date).map(part => [part.type, Number(part.value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

// The instant at which a wall clock in zone shows dayStartHour on the given calendar date,
// written as a UTC date (only its year, month and day count).
function zonedStart(calendarDate, zone) {
  const target = Date.UTC(calendarDate.getUTCFullYear(), calendarDate.getUTCMonth(), calendarDate.getUTCDate(), dayStartHour);
  let instant = target;
  for (let i = 0; i < 3; i++) {
    const shown = wallClock(new Date(instant), zone);
    if (shown === target) break;
    instant += target - shown;
  }
  return new Date(instant);
}

// The calendar date of the study day that contains date, in zone, as a UTC date.
function zonedDate(date, zone) {
  const shown = new Date(wallClock(date, zone));
  const day = new Date(Date.UTC(shown.getUTCFullYear(), shown.getUTCMonth(), shown.getUTCDate()));
  if (shown.getUTCHours() < dayStartHour) day.setUTCDate(day.getUTCDate() - 1);
  return day;
}

export function studyDayStart(date = new Date(), zone) {
  if (zoned(zone)) return zonedStart(zonedDate(date, zone), zone);
  const start = new Date(date);
  if (start.getHours() < dayStartHour) start.setDate(start.getDate() - 1);
  start.setHours(dayStartHour, 0, 0, 0);
  return start;
}

export function studyDay(date = new Date(), zone) {
  if (zoned(zone)) return zonedDate(date, zone).toISOString().slice(0, 10);
  const start = studyDayStart(date);
  return `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
}

export function nextStudyDay(date = new Date(), zone) {
  if (zoned(zone)) {
    const day = zonedDate(date, zone);
    day.setUTCDate(day.getUTCDate() + 1);
    return zonedStart(day, zone);
  }
  const next = studyDayStart(date);
  next.setDate(next.getDate() + 1);
  return next;
}

// FSRS chooses the interval; the app makes day-based reviews available at
// the beginning of that study day. Calendar arithmetic also handles DST.
export function scheduleStudyDay(card, reviewedAt, zone) {
  if (card.state !== 2) return card;
  if (zoned(zone)) {
    const day = zonedDate(reviewedAt, zone);
    day.setUTCDate(day.getUTCDate() + card.scheduled_days);
    return { ...card, due: zonedStart(day, zone) };
  }
  const due = studyDayStart(reviewedAt);
  due.setDate(due.getDate() + card.scheduled_days);
  return { ...card, due };
}
