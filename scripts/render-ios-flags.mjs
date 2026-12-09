// Renders the website's SVG flags to PNG files for the iOS app, which cannot draw SVG at run time.
// Usage: node scripts/render-ios-flags.mjs <output folder>
// Chrome draws each flag 240 points tall at twice the resolution, in the flag's own shape. A flag
// whose PNG in the output folder is newer than its SVG is kept.
import {existsSync, mkdirSync, readdirSync, readFileSync, statSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {chromium} from "playwright-core";

const flags = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public/flags");
const out = process.argv[2];
if (!out) throw new Error("Usage: node scripts/render-ios-flags.mjs <output folder>");

const files = readdirSync(flags).filter(name => name.endsWith(".svg")).sort();
mkdirSync(out, {recursive: true});
const missing = files.filter(name => {
  const png = path.join(out, name + ".png");
  return !existsSync(png) || statSync(png).mtimeMs < statSync(path.join(flags, name)).mtimeMs;
});
if (missing.length) {
  const browser = await chromium.launch({channel: "chrome", headless: true});
  try {
    const page = await browser.newPage({deviceScaleFactor: 2});
    for (const name of missing) {
      const svg = readFileSync(path.join(flags, name)).toString("base64");
      await page.setContent(`<body style="margin:0"><img id="flag" style="display:block;height:240px"
        src="data:image/svg+xml;base64,${svg}"></body>`);
      await page.locator("#flag").screenshot({path: path.join(out, name + ".png"), omitBackground: true});
    }
  } finally {
    await browser.close();
  }
}
console.log(`Flags: ${files.length} in ${out}, ${missing.length} rendered`);
