// Turns the shared library on, plays its sounds and drags one into another window, with a small
// stand-in for the library on this computer. Needs WebView2's debugging port, see
// .github/workflows/windows-app.yml.
// Run on a throwaway machine: node online.mjs <app folder> <new folder> <screenshot folder>
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import {
  check,
  dragElement,
  dragRowOf,
  makeRoomForDragging,
  notePlays,
  soundPlays,
  waitFor,
} from "./steps.mjs";
import { connect } from "./window.mjs";

const [appFolder, folder, screenshotFolder] = process.argv
  .slice(2)
  .map((argument) => path.resolve(argument));
mkdirSync(folder, { recursive: true });
mkdirSync(screenshotFolder, { recursive: true });
const backend = path.resolve(import.meta.dirname, "../../backend");
const music = path.join(folder, "Music");

const server = spawn(
  "uv",
  ["run", "python", "-m", "tests.online", path.join(folder, "online")],
  {
    cwd: backend,
    stdio: ["pipe", "pipe", "inherit"],
  },
);
const address = await new Promise((resolve) =>
  createInterface({ input: server.stdout }).once("line", (line) =>
    resolve(line.trim()),
  ),
);
const app = spawn(path.join(appFolder, "Klank.exe"), {
  env: {
    ...process.env,
    SAMPLE_LIBRARY_SHARED_ADDRESS: address,
    SAMPLE_LIBRARY_ORIGINALS_DIR: music,
  },
  stdio: "ignore",
});
const window = await connect();
const status = () =>
  window.evaluate(`document.querySelector("[role=status]")?.innerText`);
try {
  await waitFor("the first screen", () =>
    window.shows("Use Klank’s free library"),
  );
  await window.screenshot(path.join(screenshotFolder, "online-1-start.png"));
  await window.click("Use Klank’s free library");
  await waitFor("the online sounds", () => window.shows("4 sounds"));
  await waitFor("the rows", () => window.shows("Online rain.wav"));

  await notePlays(window);
  for (const position of [0, 1, 2]) {
    await window.press("ArrowDown");
    await waitFor(`online sound ${position} to be selected`, () =>
      window.evaluate(
        `document.querySelectorAll("[role=option]")[${position}].ariaSelected === "true"`,
      ),
    );
    await waitFor(`online sound ${position} to play`, () => soundPlays(window));
  }
  check("online sounds play", true);
  check("playing does not save files", !existsSync(music));
  await window.screenshot(path.join(screenshotFolder, "online-2-playing.png"));

  makeRoomForDragging(app);
  await sleep(1000);
  const kick = path.join(music, "Klank", "Online kick.wav");
  const landed = await dragRowOf(window, app, screenshotFolder, 0);
  check(`the dragged sound landed as ${landed}`, landed === kick);
  const originals = readFileSync(path.join(folder, "online", "originals.pack"));
  check(
    "it is the original file",
    originals.subarray(0, readFileSync(kick).length).equals(readFileSync(kick)),
  );
  check(
    "only that sound was saved",
    readdirSync(path.dirname(kick)).length === 1,
  );
  check(
    "the line above the list is back to normal",
    (await status()) === "4 sounds",
  );
  check(
    "dragging it again works",
    (await dragRowOf(window, app, screenshotFolder, 0)) === kick,
  );

  await window.click("On my PC");
  await waitFor(
    "only the saved sound",
    async () => (await status()) === "1 sound",
  );

  await window.click("Kit maker");
  await waitFor(
    "a kit with an online bass",
    async () =>
      (await window.shows("Online kick.wav")) && window.shows("Online sub.wav"),
  );
  await window.screenshot(path.join(screenshotFolder, "online-4-kit.png"));
  const kit = await dragElement(
    window,
    app,
    screenshotFolder,
    "footer [draggable]",
  );
  const sub = path.join(music, "Klank", "Online sub.wav");
  check(
    `the kit landed as ${kit}`,
    kit?.split(/\r?\n/).join() === [kick, sub].join(),
  );
  check(
    "only the missing sound was saved",
    readdirSync(path.dirname(kick)).length === 2,
  );
} finally {
  await window.screenshot(path.join(screenshotFolder, "online-3-end.png"));
  app.kill();
  server.kill();
}
// The app's window would keep this script running.
process.exit();
