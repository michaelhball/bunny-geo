import {createHash} from "node:crypto";

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function offlineTargetHash(place) {
  return digest([place.name, place.aliases, place.kind, place.geometry, place.small, place.approximate]);
}

function instant(value) {
  if (typeof value !== "string" || !/(Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value)))
    throw Error("Use a timestamp with a time zone for offline study.");
  return new Date(value);
}

export function offlineEvent({answer, rating, startedAt, reviewedAt, elapsedMs}, issued, clock) {
  if (![1,2,3,4].includes(rating) || !Number.isSafeInteger(elapsedMs) || elapsedMs < 0 ||
      typeof answer !== "object" || !answer || Array.isArray(answer))
    throw Error("Invalid offline rating, answer or answer duration.");
  const end = instant(reviewedAt);
  const start = startedAt === undefined ? new Date(+end - elapsedMs) : instant(startedAt);
  if (!Number.isFinite(+start) || +start < Date.parse(issued.issuedAt) - 300000 || start > end ||
      +end > +clock() + 300000) throw Error("Check the offline study timestamps and device clock.");
  const submitted = answer.reveal === true ? {reveal:true} : typeof answer.text === "string" ? {text:answer.text}
    : Array.isArray(answer.path) ? {path:answer.path} : {point:answer.point};
  return {
    answer:submitted, rating, start, end, checkedAt:new Date(Math.min(+end,+start + elapsedMs)),
    fingerprint:digest([submitted,rating,start.toISOString(),end.toISOString(),elapsedMs]),
  };
}
