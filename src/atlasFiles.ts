import { gatedFetch } from "./signInGate";

declare const __WORLD_URL__: string;
declare const __OVERVIEW_URL__: string;
// The detailed world map, and the smaller overview a map shows until the reader zooms in.
export const worldUrl = __WORLD_URL__;
export const overviewUrl = __OVERVIEW_URL__;

// Each file downloads once per page and every map shares it. A failed download starts again on the next request.
const atlasFiles = new Map<string, Promise<any>>();
export function loadAtlas(url: string) {
  let pending = atlasFiles.get(url);
  if (!pending) {
    pending = gatedFetch(url).then(r => {
      if (!r.ok) throw Error("Could not load the map. Reload to try again.");
      return r.json();
    }).catch(error => { atlasFiles.delete(url); throw error; });
    atlasFiles.set(url, pending);
  }
  return pending;
}
// Whether a download of the file has started and not failed.
export function atlasRequested(url: string) {
  return atlasFiles.has(url);
}
