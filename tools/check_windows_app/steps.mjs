// Steps that several checks of the app share.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

export function check(what, passed) {
  if (!passed) throw new Error(`Not true: ${what}`);
  console.log("ok:", what);
}

export async function waitFor(what, done, seconds = 60) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (await done()) return;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

export function powershell(script) {
  return execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
}

/** The option /D=<folder> has to be the last one, and without quotes, even when it has spaces. */
export function runInstaller(installer, options) {
  execFileSync(installer, options, {
    argv0: `"${installer}"`,
    windowsVerbatimArguments: true,
    stdio: "inherit",
  });
}

/** Prints how long the last start took, step by step. */
export function printStartTimes(appFolder) {
  const log = readFileSync(path.join(appFolder, "data/backend.log"), "utf8");
  console.log(log.match(/Start: .*/g)?.join("\n") ?? "The log has no start times");
}

/** Makes a library in the new folder "data", without opening the app's window. */
export async function importSounds(backend, data, soundFolder) {
  mkdirSync(data);
  const server = spawn(path.join(backend, "python.exe"), ["-m", "app.desktop"], {
    env: { ...process.env, SAMPLE_LIBRARY_DATA_DIR: data },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const port = await new Promise((resolve) =>
    createInterface({ input: server.stdout }).once("line", (line) => resolve(line.trim())),
  );
  const imports = `http://127.0.0.1:${port}/api/imports`;
  await fetch(imports, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folder: soundFolder }),
  });
  await waitFor("the import", async () => (await (await fetch(imports)).json())[0].status === "finished");
  server.stdin.end();
  await waitFor("the backend to close", () => server.exitCode !== null);
}

/** Has to come before the first sound, for `soundPlays`. */
export async function notePlays(window) {
  await window.evaluate(`{
    const { play } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.play = function () {
      globalThis.lastPlayed = this;
      return play.call(this);
    };
  }`);
}

/** Whether a sound got past its start since the last time. It may be over already, as some are short. */
export function soundPlays(window) {
  return window.evaluate(`{
    const plays = globalThis.lastPlayed?.currentTime > 0;
    // The next sound has to start by itself.
    if (plays) globalThis.lastPlayed = undefined;
    plays;
  }`);
}

const dragScript = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(import.meta.dirname, "drag.ps1")];

/** Puts the app's window beside the place where files are dropped. */
export function makeRoomForDragging(app) {
  execFileSync("powershell", [...dragScript, "-AppId", app.pid, "-Place"], { stdio: "inherit" });
}

export function dragRowOf(window, app, folder, index, ...options) {
  return dragElement(window, app, folder, "[role=option]", index, ...options);
}

/** Drags an element onto another window. Returns the paths of the files that landed, one per line, or null. */
export async function dragElement(window, app, folder, selector, index = 0, ...options) {
  const { x, y } = await window.evaluate(`(() => {
    const element = document.querySelectorAll("${selector}")[${index}];
    element.scrollIntoView({ block: "nearest" });
    const { left, top, height } = element.getBoundingClientRect();
    return { x: Math.round(left + 40), y: Math.round(top + height / 2) };
  })()`);
  await window.evaluate(`(() => {
    if (!globalThis.mouseLog) {
      const note = (event) => {
        const where = event.target?.innerText?.slice(0, 40).replaceAll("\\n", " ");
        const at = Math.round(event.timeStamp);
        mouseLog.push([at, event.type, event.buttons, event.clientX, event.clientY, where].join(" "));
      };
      for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) {
        addEventListener(type, note, true);
      }
    }
    globalThis.mouseLog = [];
  })()`);
  const dropLog = path.join(folder, "dropped.txt");
  execFileSync(
    "powershell",
    [...dragScript, "-AppId", app.pid, "-X", x, "-Y", y, "-DropLog", dropLog, ...options],
    { stdio: "inherit" },
  );
  console.log("The last the window saw of the mouse:", await window.evaluate("mouseLog.at(-1)"));
  console.log("The press:", await window.evaluate(`mouseLog.find((line) => line.includes("pointerdown"))`));
  if (existsSync(dropLog)) return readFileSync(dropLog, "utf8").replace("\ufeff", "").trim();
  // A drag seldom lands nothing, and this is what tells whose fault it is.
  if (!options.includes("-Cancel")) {
    console.log(`Pressed at ${x}, ${y}. The window saw:`, await window.evaluate("mouseLog.slice(0, 60)"));
  }
  return null;
}
