import type { MouseEvent } from "react";
import { navigate, pagePaths } from "./navigation";

// The name "bunnygeo", set in its own font and colour (.name in style.css) wherever the site shows it.
export function Name() {
  return <span className="name">bunnygeo</span>;
}

const tabs = ["study", "browse", "games", "stats", "settings"];

// A link to one of the website's tabs. A click with a modifier key opens it the browser's own way.
function TabLink({tab}: {tab: string}) {
  const open = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(tab);
  };
  return <a className="tab-link" href={pagePaths[tab]} onClick={open}>{tab}</a>;
}

// A line of text with each "bunnygeo" in it set as the name, and words between **two stars** in
// bold. A tab's name in bold links to that tab.
export function Named({text}: {text: string}) {
  return <>{text.split(/(\*\*[^*]+\*\*|bunnygeo)/).map((part, i) => {
    if (part === "bunnygeo") return <Name key={i} />;
    if (!(part.startsWith("**") && part.endsWith("**") && part.length > 4)) return part;
    const words = part.slice(2, -2);
    return tabs.includes(words) ? <TabLink key={i} tab={words} /> : <strong key={i}>{words}</strong>;
  })}</>;
}
