// The website's tabs and the address of each. Changing tabs adds a browser history entry.
export const pagePaths: Record<string, string> = {
  study: "/", browse: "/browse", settings: "/settings", stats: "/stats", games: "/games", continents: "/games/continents",
  outlines: "/games/outlines",
  deserts: "/games/deserts", ranges: "/games/ranges", states: "/games/states", about: "/about",
};

export function currentTab() {
  const path = location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/statistics") return "stats";
  if (path === "/study/continents") return "continents";
  return Object.keys(pagePaths).find(tab => pagePaths[tab] === path) ?? "study";
}

export function subscribeNavigation(update: () => void) {
  window.addEventListener("popstate", update);
  return () => window.removeEventListener("popstate", update);
}

export function navigate(tab: string) {
  const path = pagePaths[tab];
  if (!path || location.pathname === path) return;
  history.pushState(null, "", path);
  window.dispatchEvent(new Event("popstate"));
}
