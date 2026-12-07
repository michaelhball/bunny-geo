import { gatedFetch } from "./signInGate";

let studyAccount: string | null = null;
let previewAccounts = false;
// Sends one request to the JSON API for the signed-in study account and returns the reply.
export async function api(route: string, method = "GET", data?: any, signal?: AbortSignal) {
  const r = await gatedFetch("/api" + route, {
    method, signal,
    ...(["/study/opening","/study/upcoming","/study/pin-outlines"].includes(route) && {priority:"low" as const}),
    ...(route === "/study/rate" && {keepalive:true}),
    headers: { "Content-Type": "application/json", ...(studyAccount && {"X-Bunny-Geo-Account":studyAccount}) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  // A gateway in front of the server can answer with a page instead of JSON.
  const result = await r.json().catch(() => {
    throw Object.assign(Error("The server could not be reached. Try again."), {status:r.status, retry:true});
  });
  if (!r.ok) throw Object.assign(Error(result.error || "Request failed."), {status:r.status, retry:result.retry});
  const account = r.headers.get("X-Bunny-Geo-Account");
  if (studyAccount && account !== studyAccount) throw Error("Your signed-in account changed. Reload this page.");
  if (account) studyAccount = account;
  if (route === "/study/overview") previewAccounts = r.headers.get("X-Bunny-Geo-Preview") === "accounts";
  return result;
}
// Whether the last study overview said the server offers local test accounts.
export function offersPreviewAccounts() {
  return previewAccounts;
}
// A rating stays in local storage until the server confirms it. The next visit sends any
// rating still stored.
// The original unscoped keys belong to the owner on this origin.
function ratingPrefix() {
  return studyAccount && studyAccount !== "owner"
    ? "bunny-geo.account." + studyAccount + ".pending-rating." : "bunny-geo.pending-rating.";
}
function pendingStore() {
  try { return window.localStorage; } catch { return undefined; }
}
export function rememberRating(token:string, rating:number) {
  try {
    const store = pendingStore(), key = ratingPrefix() + token;
    const existing = Number(store?.getItem(key));
    if ([1,2,3,4].includes(existing)) return existing;
    store?.setItem(key, String(rating));
  } catch { /* Storage restrictions still allow an online, acknowledged rating. */ }
  return rating;
}
export function forgetRating(token:string) {
  try { pendingStore()?.removeItem(ratingPrefix() + token); } catch { /* Online save has completed. */ }
}
export async function recoverRatings() {
  const store = pendingStore();
  if (!store) return 0;
  let count = 0;
  const pendingPrefix = ratingPrefix();
  for (const key of Object.keys(store).filter(key => key.startsWith(pendingPrefix))) {
    const token = key.slice(pendingPrefix.length), rating = Number(store.getItem(key));
    // Another tab can receive its acknowledgement while this tab is opening.
    if (!rating) continue;
    try {
      await api("/study/rate", "POST", {token,rating});
      count++;
    } catch (error:any) {
      // Keep the rating unless the server says sending it again can never succeed.
      if (error.retry === false) forgetRating(token);
      throw error;
    }
    forgetRating(token);
  }
  return count;
}
