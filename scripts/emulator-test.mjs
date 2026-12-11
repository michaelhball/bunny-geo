// Uses the Android app on an emulator or device the way a learner does, through adb and
// the screen's accessibility tree, and fails if progress is lost or the app crashes:
//
//   1. A fresh install studies a card, and keeps it after the app is stopped and relaunched.
//   2. An earlier release studies a card, the current build installs over it, and the
//      review is still there and studying goes on.
//   3. The phone backs up, the app is uninstalled and installed again, and Android's
//      restore brings the reviews back.
//
// Usage: node scripts/emulator-test.mjs --serial <adb serial> --current <apk>
//          [--previous <version>=<apk> ...] [--artifacts <folder>]
// The APKs must be offlineTest builds signed with the same key (scripts/build-release-apk.mjs).
// The test uninstalls that app first, and leaves Android's backup settings as it found them.
import {execFileSync} from "node:child_process";
import {mkdirSync, writeFileSync} from "node:fs";
import path from "node:path";
import {parseArgs} from "node:util";

const {values} = parseArgs({options:{
  serial:{type:"string"}, current:{type:"string"}, previous:{type:"string", multiple:true, default:[]}, artifacts:{type:"string"},
}});
if (!values.serial || !values.current) throw Error("Usage: emulator-test.mjs --serial <serial> --current <apk> [--previous <version>=<apk>]");
const app = "me.mhsb.geo.offlineTest";
const adbPath = process.env.ANDROID_HOME ? path.join(process.env.ANDROID_HOME, "platform-tools/adb") : "adb";
function adb(...args) {
  const run = () => execFileSync(adbPath, ["-s", values.serial, ...args], {encoding:"utf8", stdio:["ignore", "pipe", "pipe"], maxBuffer:64 << 20});
  try { return run(); }
  catch (error) {
    // The adb server restarts now and then; the command then runs once more.
    if (!/daemon not running|daemon started/.test(error.stderr ?? "")) throw error;
    return run();
  }
}
const shell = (...args) => adb("shell", ...args);
// bmgr exits with status 255 even when it succeeds, so its output is what counts.
function bmgr(...args) {
  try { return shell("bmgr", ...args); }
  catch (error) { return error.stdout ?? ""; }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const entities = {"&amp;":"&", "&lt;":"<", "&gt;":">", "&quot;":'"', "&apos;":"'", "&#10;":"\n"};
const decode = s => s.replace(/&(amp|lt|gt|quot|apos|#10);/g, m => entities[m]);

// The views on screen, in the order the accessibility tree lists them.
let lastDump = "";
async function screen() {
  for (let attempt = 0; ; attempt++) {
    try {
      shell("uiautomator", "dump", "/sdcard/window.xml");
      lastDump = adb("exec-out", "cat", "/sdcard/window.xml");
      return [...lastDump.matchAll(/<node [^>]*>/g)].map(([node]) => {
        const attr = name => decode(node.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? "");
        const [x1, y1, x2, y2] = attr("bounds").match(/\d+/g).map(Number);
        return {text:attr("text"), label:attr("content-desc"), x:(x1 + x2) >> 1, y:(y1 + y2) >> 1};
      });
    } catch (error) {
      // The dump fails while the screen animates; try again shortly.
      if (attempt >= 5) throw error;
      await sleep(1000);
    }
  }
}

async function find(pattern, timeout = 20000) {
  const until = Date.now() + timeout;
  for (;;) {
    const views = await screen();
    const view = views.find(v => pattern.test(v.text) || pattern.test(v.label));
    if (view) return view;
    // A slow emulator can report that another app, such as the system UI, is not responding.
    const wait = views.some(v => / isn.t responding$/.test(v.text)) && views.find(v => v.text === "Wait");
    if (wait && !views.some(v => v.text.includes("bunnygeo") && / isn.t responding$/.test(v.text))) {
      shell("input", "tap", String(wait.x), String(wait.y));
      continue;
    }
    if (Date.now() > until) throw Error(`Nothing on screen matches ${pattern}.`);
    await sleep(700);
  }
}

async function tap(pattern) {
  const view = await find(pattern);
  shell("input", "tap", String(view.x), String(view.y));
  await sleep(800);
}

function install(apk, replace = false) {
  adb("install", ...(replace ? ["-r"] : []), apk);
}
function uninstall() {
  try { adb("uninstall", app); } catch { /* not installed */ }
}
async function launch() {
  const activity = shell("cmd", "package", "resolve-activity", "--brief", "-c", "android.intent.category.LAUNCHER", app).trim().split("\n").at(-1);
  shell("am", "start", "-W", "-n", activity);
  await find(/^study$/);
}
function stop() { shell("am", "force-stop", app); }

// Starts studying unless a question is already open, shows the answer, moves on with Next (Again
// in the earlier releases the upgrade installs), and waits for the next screen.
async function studyOneCard() {
  await tap(/^study$/);
  if (/^Start studying$/.test((await find(/^Start studying$|^Study options$/)).text)) await tap(/^Start studying$/);
  await tap(/^Study options$/);
  await tap(/^Show answer$/);
  await tap(/^(Next|Again)\b/);
  await find(/^Study options$|^Start studying$|^Check answer$/);
}

async function totalReviews() {
  await tap(/^stats$/);
  // The stats screen fills in once the collection answers.
  await find(/^Total reviews$/, 30000);
  const views = await screen(), label = views.findIndex(v => v.text === "Total reviews");
  if (label < 0) throw Error("The stats screen shows no total reviews.");
  const total = Number(views[label + 1]?.text);
  await tap(/^study$/);
  return total;
}

async function expectReviews(expected, step) {
  const total = await totalReviews();
  if (total !== expected) throw Error(`${step}: the stats show ${total} reviews, expected ${expected}.`);
  console.log(`ok  ${step}: ${total} review${total === 1 ? "" : "s"}`);
}

function crashes() {
  return adb("logcat", "-b", "crash", "-d").split("\n").filter(line => line.includes(app));
}

// Android's backup settings, so the test can put them back as it found them.
function backupSettings() {
  return {
    enabled:/currently enabled/.test(bmgr("enabled")),
    transport:bmgr("list", "transports").split("\n").find(line => line.trim().startsWith("*"))?.replace("*", "").trim(),
    autoRestore:shell("settings", "get", "secure", "backup_auto_restore").trim(),
  };
}
function restoreBackupSettings({enabled, transport, autoRestore}) {
  if (transport) bmgr("transport", transport);
  bmgr("enable", String(enabled));
  if (autoRestore === "null") shell("settings", "delete", "secure", "backup_auto_restore");
  else shell("settings", "put", "secure", "backup_auto_restore", autoRestore);
}

async function backupRoundTrip(expected) {
  // Leaving the app writes its progress backup file.
  shell("input", "keyevent", "KEYCODE_HOME");
  await sleep(2000);
  bmgr("enable", "true");
  bmgr("transport", "com.android.localtransport/.LocalTransport");
  const result = bmgr("backupnow", app);
  if (!/Backup finished with result: Success/.test(result)) throw Error("Android's backup failed: " + result.trim());
  uninstall();
  bmgr("autorestore", "true");
  install(values.current);
  await launch();
  await expectReviews(expected, "Android restores the progress backup after a reinstall");
}

async function main() {
  adb("logcat", "-b", "crash", "-c");
  // Until the backup check, an install starts empty even if Android holds a backup of the app.
  bmgr("autorestore", "false");
  uninstall();
  install(values.current);
  await launch();
  await studyOneCard();
  await expectReviews(1, "A fresh install saves a rating");
  stop();
  await launch();
  await expectReviews(1, "The rating is still there after the app is stopped and relaunched");
  await studyOneCard();
  await expectReviews(2, "Studying goes on after the relaunch");

  for (const previous of values.previous) {
    const [version, apk] = previous.split("=");
    uninstall();
    install(apk);
    await launch();
    await studyOneCard();
    stop();
    install(values.current, true);
    await launch();
    await expectReviews(1, `The update over ${version} keeps its rating`);
    await studyOneCard();
    await expectReviews(2, `Studying goes on after the update over ${version}`);
  }

  await backupRoundTrip(2);
  const crashed = crashes();
  if (crashed.length) throw Error("The app crashed:\n" + crashed.join("\n"));
  console.log("ok  The app did not crash");
}

const settings = backupSettings();
try {
  await main();
} catch (error) {
  console.error("FAIL " + error.message);
  process.exitCode = 1;
  if (values.artifacts) {
    // The screen, its accessibility tree and the log at the failure, for the CI run's artifacts.
    mkdirSync(values.artifacts, {recursive:true});
    writeFileSync(path.join(values.artifacts, "window.xml"), lastDump);
    try {
      writeFileSync(path.join(values.artifacts, "screen.png"),
        execFileSync(adbPath, ["-s", values.serial, "exec-out", "screencap", "-p"], {maxBuffer:64 << 20}));
      writeFileSync(path.join(values.artifacts, "logcat.txt"), adb("logcat", "-d", "-t", "5000"));
    } catch (capture) { console.error("Could not save the screen or log: " + capture.message); }
  }
} finally {
  restoreBackupSettings(settings);
}
