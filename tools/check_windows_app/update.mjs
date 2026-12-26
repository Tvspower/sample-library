// Updates the app with its own button, in the middle of tagging. First with a damaged update.
// Needs WebView2's debugging port, see .github/workflows/windows-app.yml, and make_update.ps1.
// Run on a throwaway machine as administrator:
// node update.mjs <old app, which is changed> <folder of the update> <port of its address> <folder of sounds> <screenshot folder>
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { check, importSounds, waitFor } from "./steps.mjs";
import { connect } from "./window.mjs";

const [oldApp, update, , soundFolder, screenshotFolder] = process.argv
  .slice(2)
  .map((argument) => path.resolve(argument));
const port = Number(process.argv[4]);
const program = path.join(oldApp, "Klank.exe");
const backend = path.join(oldApp, "backend");
const data = path.join(oldApp, "data");
const allSounds = `${readdirSync(soundFolder).length} sounds`;
const TAGGED = 3;

/** Runs a query with the app's own Python, and returns the first number of the answer. */
function query(sql) {
  const script = `import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as library:
    row = library.execute(sys.argv[2]).fetchone()
    print(row[0] if row else 0)`;
  const options = ["-c", script, path.join(data, "library.db"), sql];
  return Number(execFileSync(path.join(backend, "python.exe"), options, { encoding: "utf8" }));
}

const manifest = JSON.parse(readFileSync(path.join(update, "latest.json"), "utf8"));
const installer = readFileSync(path.join(update, "setup.exe"));
const damaged = Buffer.from(installer);
damaged[damaged.length - 1] ^= 1;
let served = damaged;
const server = createServer((request, response) => {
  response.end(request.url === "/latest.json" ? JSON.stringify(manifest) : served);
});
await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));

await importSounds(backend, data, soundFolder);
// As if the tagging had come this far, and replaced what the names said. The checks do not download the real AI model.
query(`INSERT OR REPLACE INTO analysis (sample_id, category, analysis_version)
  SELECT id, 'Drums', '${manifest.analysis_version}' FROM samples ORDER BY id LIMIT ${TAGGED}`);
query(`UPDATE samples SET status = 'analyzed' WHERE id IN (
  SELECT sample_id FROM analysis WHERE analysis_version = '${manifest.analysis_version}')`);
// Would survive only if the update left the old Python files behind.
const leftover = path.join(backend, "app/from_an_old_version.py");
writeFileSync(leftover, "");
const oldProgram = readFileSync(program);

spawn(program, { stdio: "ignore", detached: true }).unref();
let window = await connect();
try {
  await waitFor("the update to be offered", () => window.shows("Update available"));
  await window.screenshot(path.join(screenshotFolder, "update-1-offered.png"));
  await waitFor("unfinished tagging", () => window.shows(`${TAGGED} of ${allSounds}`));

  await window.click("Settings");
  await waitFor("the settings", () => window.shows("What changed"));
  await window.click("What changed");
  await waitFor("the update's patch notes", () => window.shows("A test of the patch notes."));
  await window.screenshot(path.join(screenshotFolder, "update-1-patch-notes.png"));
  // The first such button closes the settings, and the notes with them.
  await window.click("Close");

  await window.click("Update available");
  await waitFor("the damaged update to be refused", () => window.shows("This update is damaged"));
  await window.screenshot(path.join(screenshotFolder, "update-2-refused.png"));
  check("a damaged update changes nothing", existsSync(leftover) && readFileSync(program).equals(oldProgram));

  served = installer;
  await window.click("Update available");
  await waitFor("the old version to be replaced", () => !existsSync(leftover), 120);
  // The installer opens the app again when it is done.
  window = await connect();
  await waitFor("the library to open", () => window.shows(allSounds));
  await window.screenshot(path.join(screenshotFolder, "update-3-updated.png"));
  check("the new version runs", !readFileSync(program).equals(oldProgram));
  check("the new version offers no update", !(await window.shows("Update available")));
  const kept = query(`SELECT count(*) FROM samples JOIN analysis ON sample_id = id
    WHERE status = 'analyzed' AND analysis_version = '${manifest.analysis_version}'`);
  check("finished tags are kept, and need no second run", kept >= TAGGED);
} catch (error) {
  console.log("The backend's log:", readFileSync(path.join(data, "backend.log"), "utf8"));
  // A window that has closed never answers.
  const text = await Promise.race([window.evaluate("document.body.innerText"), sleep(5000, "nothing")]);
  console.log("The window showed:", text);
  throw error;
}
// The server and the app's window would keep this script running.
process.exit();
