import {openStudyCollection} from "../../server/store.mjs";
import {deviceReviewPage} from "../../server/device-reviews.mjs";
import {studyRoute} from "../../server/study-route.mjs";
import {oneStatement} from "./one-statement.mjs";
export {migrate} from "./migrate.mjs";

const db = {
  exec(sql) { deviceSql("run", oneStatement(sql), []); },
  prepare(sql) {
    oneStatement(sql);
    return {
      get(...args) { return JSON.parse(deviceSql("get", sql, args)) ?? undefined; },
      all(...args) { return JSON.parse(deviceSql("all", sql, args)); },
      run(...args) { deviceSql("run", sql, args); },
    };
  },
};
let collection, pinTarget;
export function request(path, query, method, input, wrapLists = true) {
  collection ??= openStudyCollection(db, [], () => new Date(), {timeZone:deviceZone});
  if (path === "device/next-preview") return JSON.stringify(collection.upcoming(input.token,input.shuffle,1)[0] ?? {});
  if (path === "device/check") {
    const result = collection.check(input.token,input.answer,input);
    // Text and choice cards have no answer map on Android.
    if (!input.displayMap) result.place = {...result.place,geometry:undefined};
    return JSON.stringify(result);
  }
  if (path === "device/warm-grading") { collection.places(); return "{}"; }
  if (path === "device/prepare-pin") { pinTarget = input; return "{}"; }
  if (path === "device/grade-pin") return JSON.stringify(collection.gradeDownloaded("locate", pinTarget, input));
  if (path === "device/grade") return JSON.stringify(collection.gradeDownloaded(input.mode, input.place, input.answer));
  if (path === "device/reviews") return JSON.stringify(deviceReviewPage(db,input.cursor));
  // Ratings on this phone after the upload cursor, which still have to reach the account.
  if (path === "device/pending") return JSON.stringify(db.prepare(`SELECT count(*) AS count FROM reviews r
    JOIN study_attempts a ON a.review_id=r.id WHERE r.rowid>? AND r.undone=0`).get(input.cursor));
  if (path === "device/apply-changes") return JSON.stringify(collection.applyAccountChanges(input));
  if (path === "device/progress") return JSON.stringify(collection.progressBackup());
  if (path === "device/restore-progress") return JSON.stringify(collection.restoreProgress(input));
  if (path === "device/profile") return JSON.stringify({settings:collection.settings(), games:collection.continents.backup(),
    desertGame:collection.deserts.backup(), rangeGame:collection.ranges.backup(), stateGame:collection.states.backup(),
    paused:db.prepare("SELECT id FROM cards WHERE suspended=1").all().map(row => row.id)});
  const searchParams = new Map(Object.entries(query));
  const result = studyRoute(collection, {pathname:"/api/" + path, searchParams}, method, input);
  if (result === undefined) throw Error("Unknown study operation.");
  return JSON.stringify(wrapLists && Array.isArray(result) ? {items:result} : result);
}
