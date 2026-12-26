// Uses the built Windows app like a person would, then checks that it leaves nothing behind.
// Needs WebView2's debugging port, see .github/workflows/windows-app.yml.
// Run on a throwaway machine: node check.mjs <app folder> <folder of sounds> <screenshot folder>
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { dragRowOf, makeRoomForDragging, printStartTimes } from "./steps.mjs";
import { connect } from "./window.mjs";

const [appFolder, soundFolder, screenshotFolder] = process.argv.slice(2);
const LONGEST_PATH = 259;
// A little longer than STAY_AWAKE in sleep.rs.
const UNTIL_ASLEEP = 40_000;
addLongPaths();
const sounds = readdirSync(soundFolder, { recursive: true })
  .map((name) => path.join(soundFolder, name))
  .filter((file) => path.extname(file) && file.length <= LONGEST_PATH)
  .sort((a, b) => (path.basename(a) < path.basename(b) ? -1 : 1));
const allSounds = `${sounds.length} sounds`;
mkdirSync(screenshotFolder, { recursive: true });

/** Adds one sound with the longest path most Windows programs can open, and one beyond that. */
function addLongPaths() {
  const start = path.join(soundFolder, "Long Path ");
  const longest = `${start}${"x".repeat(LONGEST_PATH - start.length - 4)}.wav`;
  const tooLong = path.join(soundFolder, "y".repeat(150), `Too Long ${"y".repeat(100)}.wav`);
  mkdirSync(path.dirname(tooLong));
  writeSound(longest, 1);
  writeSound(tooLong, 2);
}

/** The app shows identical files once, so each copy needs a different last byte. */
function writeSound(file, lastByte) {
  const sound = readFileSync(path.join(soundFolder, "HiHat Closed.wav"));
  sound[sound.length - 1] = lastByte;
  writeFileSync(file, sound);
}

function startApp(...options) {
  const started = spawn(path.join(appFolder, "Klank.exe"), options, {
    stdio: ["ignore", "inherit", "inherit"],
  });
  started.on("exit", (code) => console.log("The app ended with code", code));
  return started;
}

/** Types into whichever window is in front, as a person would. */
function sendKeys(keys) {
  const script = `Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.SendKeys]::SendWait('${keys}')`;
  execFileSync("powershell", ["-NoProfile", "-Command", script]);
}

function appIsInFront() {
  const script = `Add-Type -Namespace Native -Name Window -MemberDefinition '
      [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
      [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);'
    $process = 0
    [void][Native.Window]::GetWindowThreadProcessId([Native.Window]::GetForegroundWindow(), [ref]$process)
    $process`;
  const front = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  return Number(front) === app.pid;
}

function titleInFront() {
  const script = `Add-Type -Namespace Native -Name Title -MemberDefinition '
      [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int length);'
    $text = New-Object System.Text.StringBuilder 200
    [void][Native.Title]::GetWindowText([Native.Title]::GetForegroundWindow(), $text, 200)
    $text.ToString()`;
  return execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
}

function backendIsRunning() {
  const script = "(Get-Process python -ErrorAction SilentlyContinue).Path";
  const paths = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  return paths.includes(path.join("Klank", "backend"));
}

function closeWindow() {
  const close = `if (-not (Get-Process -Id ${app.pid}).CloseMainWindow()) { exit 1 }`;
  execFileSync("powershell", ["-NoProfile", "-Command", close]);
}

/** Opens the app while it runs. That shows its window, and the second copy ends. */
async function openAgain() {
  const second = startApp();
  await waitFor("the second copy to end", () => second.exitCode !== null);
  await waitFor("the full window to come back", () => hasVisibleWindow() && appIsInFront());
}

/** Whether the full or the small window is on the screen. The app also has helper windows without a title. */
function hasVisibleWindow() {
  const script = `Add-Type -Namespace Native -Name Windows -MemberDefinition '
      delegate bool Visit(IntPtr window, IntPtr extra);
      [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr extra);
      [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
      [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int length);
      public static int Count(uint app) {
        int count = 0;
        EnumWindows((window, extra) => {
          uint process;
          GetWindowThreadProcessId(window, out process);
          var title = new System.Text.StringBuilder(200);
          GetWindowText(window, title, 200);
          if (process == app && IsWindowVisible(window) && title.ToString().StartsWith("Klank")) count++;
          return true;
        }, IntPtr.Zero);
        return count;
      }'
    [Native.Windows]::Count(${app.pid})`;
  return Number(execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" })) > 0;
}

/** The memory of the app, its windows and its backend, that other programs cannot use. Task Manager shows this too. */
function memoryInMegabytes() {
  const script = `$all = Get-CimInstance Win32_Process
    $ids = @(${app.pid})
    do { $count = $ids.Count; $ids = @(${app.pid}) + @($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object ProcessId) } while ($ids.Count -ne $count)
    $used = Get-CimInstance Win32_PerfRawData_PerfProc_Process | Where-Object { $ids -contains $_.IDProcess }
    [Math]::Round(($used | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB)`;
  return Number(execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }));
}

/** What Windows starts when the person signs in. An administrator's choice is kept elsewhere. */
function startedWithWindows() {
  const script = `foreach ($root in 'HKCU:', 'HKLM:') {
    (Get-ItemProperty "$root\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -ErrorAction SilentlyContinue).Klank }`;
  return execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
}

/** Turns a switch in the settings on or off. */
async function flip(label, on) {
  const state = `document.querySelector("[role=switch][aria-label='${label}']")?.ariaChecked`;
  await waitFor(`the switch "${label}"`, async () => (await window.evaluate(state)) === String(!on));
  await window.evaluate(`document.querySelector("[role=switch][aria-label='${label}']").click()`);
  await waitFor(`"${label}" to change`, async () => (await window.evaluate(state)) === String(on));
}

async function waitFor(what, check, seconds = 40) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const dragRow = (index, ...options) => dragRowOf(window, app, screenshotFolder, index, ...options);

/** The folders where Windows programs usually leave their files. */
function userFolders() {
  const folders = [process.env.APPDATA, process.env.LOCALAPPDATA, process.env.TEMP];
  return folders.flatMap((folder) => readdirSync(folder).map((name) => path.join(folder, name)));
}

/** Opens the panel or list behind a button, once the button is there. */
async function clickWhenShown(text) {
  await waitFor(`the button "${text}"`, () =>
    window.evaluate(`[...document.querySelectorAll("button")]
      .some((button) => button.innerText === ${JSON.stringify(text)})`),
  );
  await window.click(text);
}

/** Copies the selected sound to the FL Studio folder, through a new collection. */
async function copyThroughCollection() {
  await waitFor("the collections", () =>
    window.evaluate(`document.querySelector("[aria-label='New collection']")?.focus();
      document.activeElement.ariaLabel === "New collection"`),
  );
  await window.type("Night drive");
  await window.click("Create");
  await waitFor("the sound to be collected", () =>
    window.evaluate(`document.querySelector("[aria-label='Add to collection'] :checked") !== null`),
  );
  await clickWhenShown("Collections");
  await clickWhenShown("Copy to a folder");
  await waitFor("the folder in Documents", () => window.shows("Copies the sounds to"));
  await window.click("Copy");
  await waitFor("the copy to end", () => window.shows("1 sound copied."));
  await window.screenshot(path.join(screenshotFolder, "4-fl-studio-folder.png"));
  await window.click("Open folder");
  return window.evaluate(`document.querySelector("[aria-label='Copy to a folder'] strong").innerText`);
}

function selectedInExplorer() {
  const script = `(New-Object -ComObject Shell.Application).Windows() |
    ForEach-Object { $_.Document.SelectedItems() } | ForEach-Object Path`;
  return execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
}

const before = new Set(userFolders());

let app = startApp();
let window = await connect();
try {
  await waitFor("the empty library", () => window.shows("Where should your sounds come from?"));
  printStartTimes(appFolder);

  await window.click("Choose a folder");
  // A slow machine takes a while to open it, and keys typed before that are lost.
  await waitFor("the folder window", () => titleInFront() === "Choose a folder of sounds");
  await sleep(2000);
  await window.screenshot(path.join(screenshotFolder, "1-empty.png"));
  let attempt = 0;
  await waitFor("the imported sounds", async () => {
    if (await window.shows(allSounds)) return true;
    // Keys can still get lost, so the path is typed again when nothing has come of it.
    if (attempt++ % 4 === 0) sendKeys(`^a${soundFolder}`);
    // The first Enter opens the folder, and a later one chooses it.
    sendKeys("{ENTER}");
    await sleep(2000);
    return false;
  });
  await window.click("Settings");
  // Only a finished import can be updated.
  await waitFor("the import to end", () => window.shows("Update\n"));
  console.log("ok: imported the folder chosen in the Windows folder window");
  await window.evaluate('document.querySelector("details").open = true');
  await waitFor("the reason a sound was skipped", () => window.shows("longer than 259 characters"));
  await window.screenshot(path.join(screenshotFolder, "5-settings.png"));
  await window.click("Close");
  await waitFor("the sounds after closing the settings", () => window.shows(allSounds));
  await waitFor("the rows", () => window.evaluate(`document.querySelector("[role=option] [title]") !== null`));
  console.log("ok: a path that is too long is listed with the reason");

  for (const position of sounds.keys()) {
    await window.press("ArrowDown");
    await waitFor(`${sounds[position]} to play`, () =>
      window.evaluate(`
        document.querySelector("[aria-selected=true]")?.parentElement.style.transform ===
          "translateY(${position * 42}px)" &&
        parseFloat(document.querySelector("[aria-selected=true] .bg-white").style.left) > 0`),
    );
  }
  console.log("ok: played every sound with the keyboard");
  await window.screenshot(path.join(screenshotFolder, "2-playing.png"));

  // The line about tagging goes away when the tagging ends, which would move the rows during a drag.
  await waitFor("the tagging to pause or end", () =>
    window.evaluate(`(() => {
      const line = document.querySelector("[aria-label=Tagging]");
      const button = line?.querySelector("button");
      if (button?.innerText === "Pause") button.click();
      return !line || /^Tagging (paused|stopped)/.test(line.innerText);
    })()`),
  );
  // Before any row is measured, because the filters wrap in a narrower window and push the rows down.
  makeRoomForDragging(app);
  await sleep(1000);
  for (const [index, file] of sounds.entries()) {
    const landed = await dragRow(index);
    if (landed !== file) throw new Error(`Dragging ${file} gave ${landed}`);
  }
  console.log("ok: dragged every original file into another window:", sounds);
  if ((await dragRow(0, "-Cancel")) !== null) throw new Error("Esc did not cancel the drag");
  if ((await dragRow(0)) === null) throw new Error("Dragging after Esc did not work");
  console.log("ok: Esc cancels a drag, and the next one works");
  await waitFor("every finished drag, but not the cancelled one, to be remembered", () =>
    window.evaluate(`performance.getEntriesByType("resource")
      .filter(({ name, responseStatus }) => name.endsWith("/drags") && responseStatus === 204)
      .length === ${sounds.length + 1}`),
  );
  // The first sound was dragged again last, so it comes before the others.
  await window.click("Recently used");
  await waitFor("the recently used sounds, the latest first", async () => {
    const names = await window.evaluate(
      `[...document.querySelectorAll("[role=option] [title]")].map((name) => name.innerText)`,
    );
    return names[0] === path.basename(sounds[0]) && names[1] === path.basename(sounds.at(-1));
  });
  await window.click("All sounds");
  // The line about tagging can hold the same words before the list has loaded.
  await waitFor("all sounds", () =>
    window.evaluate(`document.querySelector("[role=status]").innerText === "${allSounds}"`),
  );
  await window.press("ArrowDown");
  console.log("ok: finished drags are remembered as recently used");

  const otherProgram = spawn("notepad.exe");
  await waitFor("another program to come in front", () => !appIsInFront());
  sendKeys("^+ ");
  await waitFor("the hotkey to bring the small window in front", appIsInFront);
  const fullWindow = window;
  window = await connect({ small: true });
  await waitFor("the sounds in the small window", () => window.shows(allSounds));
  await waitFor("the cursor in the search box", () =>
    window.evaluate(`document.activeElement.ariaLabel === "Search"`),
  );
  sendKeys("snare");
  await waitFor("the typed search", () => window.shows("1 sound\n"));
  sendKeys("^a{BACKSPACE}");
  await waitFor("all sounds in the small window again", () => window.shows(allSounds));
  // No sound is selected yet, so pressing this one opens the bar at the bottom, right over it.
  const lastVisible = await window.evaluate(`(() => {
    const { bottom } = document.querySelector("[role=listbox]").getBoundingClientRect();
    return [...document.querySelectorAll("[role=option]")]
      .findLastIndex((row) => row.getBoundingClientRect().bottom <= bottom);
  })()`);
  const fromBelow = await dragRow(lastVisible);
  if (fromBelow !== sounds[lastVisible]) throw new Error(`Dragging the last visible row gave ${fromBelow}`);
  await window.press("ArrowDown");
  await waitFor("the first sound in the small window", () => window.shows("Find similar"));
  await window.screenshot(path.join(screenshotFolder, "3-small.png"));
  // Unlike a sound that ends by itself, stopping one calls this.
  await window.evaluate(`{
    const { pause } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.pause = function () {
      document.body.dataset.stopped = "yes";
      pause.call(this);
    };
  }`);
  const smallWindow = window;
  const landed = await dragRow(0);
  if (landed !== sounds[0]) throw new Error(`Dragging from the small window gave ${landed}`);
  if (!(await window.evaluate(`document.body.dataset.stopped === "yes"`))) {
    throw new Error("Dragging did not stop the sound");
  }
  // Hiding the window has to stop it too, which is checked next.
  await window.evaluate("delete document.body.dataset.stopped");
  window = fullWindow;
  console.log("ok: the small window finds, plays and drags sounds");
  if (!appIsInFront()) sendKeys("^+ ");
  await waitFor("the small window to be in front after the drag", appIsInFront);
  sendKeys("^+ ");
  await waitFor("the hotkey to hide the small window", () => !appIsInFront());
  await waitFor("the hidden small window to stop its sound", () =>
    smallWindow.evaluate(`document.body.dataset.stopped === "yes"`),
  );
  if (!/^-?\d+ -?\d+ \d+ \d+$/.test(readFileSync(path.join(appFolder, "data", "small-window.txt"), "utf8"))) {
    throw new Error("The place of the small window was not saved");
  }
  sendKeys("^+ ");
  await waitFor("the hotkey to show the small window again", appIsInFront);
  console.log("ok: Ctrl+Shift+Space shows and hides the small window");

  await window.click("Settings");
  await clickWhenShown("Ctrl+Shift+Space");
  await window.evaluate(`[...document.querySelectorAll("button")]
    .find((button) => button.innerText.startsWith("Press new keys")).focus()`);
  await window.press("KeyL", { ctrlAlt: true });
  await waitFor("the new hotkey", () => window.shows("Ctrl+Alt+L"));
  sendKeys("^%l");
  await waitFor("the new hotkey to hide the small window", () => !appIsInFront());
  sendKeys("^+ ");
  await sleep(1000);
  if (appIsInFront()) throw new Error("The old hotkey still works");
  sendKeys("^%l");
  await waitFor("the new hotkey to show the small window", appIsInFront);
  otherProgram.kill();
  console.log("ok: the hotkey can be changed");

  await window.click("Close");
  await waitFor("the rows", () => window.evaluate(`document.querySelector("[role=option] [title]") !== null`));
  await window.press("ArrowDown");
  await clickWhenShown("Collect");
  const flFolder = await copyThroughCollection();
  const copies = readdirSync(path.join(flFolder, "Night drive"));
  if (copies.length !== 1) throw new Error(`The FL Studio folder holds ${copies}`);
  await waitFor("File Explorer to show the folder", () => selectedInExplorer() === flFolder);
  console.log("ok: copied a collection to the FL Studio folder:", path.join(flFolder, "Night drive", copies[0]));

  // Closing means the full window here, so the small one is put away first.
  if (!appIsInFront()) sendKeys("^%l");
  await waitFor("the small window to be in front", appIsInFront);
  sendKeys("^%l");
  await waitFor("the small window to be hidden", () => !appIsInFront());
  await sleep(UNTIL_ASLEEP);
  const memoryWhileOpen = memoryInMegabytes();
  console.log("Memory with the window open:", memoryWhileOpen, "MB");
  // The sleeping window has to know about this when it is shown.
  await window.evaluate(`localStorage.setItem("project BPM", "97")`);
  sendKeys("^%l");
  await waitFor("the sleeping small window to come back", appIsInFront);
  await waitFor("the new project BPM in the small window", () =>
    smallWindow.evaluate(`document.querySelector('[aria-label="Project BPM"]')?.value === "97"
      || document.body.innerText.includes("97 BPM")`),
  );
  sendKeys("^%l");
  await waitFor("the small window to be hidden after its sleep", () => !appIsInFront());
  closeWindow();
  await waitFor("the note that the app keeps running", () => titleInFront() === "Klank is still running");
  sendKeys("{ENTER}");
  await waitFor("every window to be hidden", () => !hasVisibleWindow());
  await sleep(UNTIL_ASLEEP);
  const memoryWhileHidden = memoryInMegabytes();
  console.log("Memory next to the clock:", memoryWhileHidden, "MB");
  if (memoryWhileHidden >= memoryWhileOpen) throw new Error("The hidden window did not give memory back");
  if (app.exitCode !== null || !backendIsRunning()) throw new Error("The app did not keep running");
  sendKeys("^%l");
  await waitFor("the hotkey to work without the full window", appIsInFront);
  sendKeys("^%l");
  await waitFor("the small window to be hidden again", () => !hasVisibleWindow());
  await openAgain();
  await waitFor("the library in the window that slept", () => window.shows(allSounds));
  closeWindow();
  await waitFor("the window to be hidden without a note", () => !hasVisibleWindow());
  await openAgain();
  console.log("ok: the app keeps running, and opening it again shows its window");

  await window.click("Settings");
  await flip("Start Klank with Windows", true);
  if (!/Klank\.exe"? --hidden$/.test(startedWithWindows())) {
    throw new Error(`Windows would start ${startedWithWindows()}`);
  }
  await flip("Start Klank with Windows", false);
  if (startedWithWindows()) throw new Error("Windows would still start the app");
  console.log("ok: the app can start with Windows, and stop doing so");

  await flip("Keep running when I close the window", false);
  closeWindow();
  await waitFor("the app to close", () => app.exitCode !== null);
  await waitFor("the backend to close", () => !backendIsRunning(), 15);
  console.log("ok: closing the window closes the backend");

  app = startApp();
  window = await connect();
  await waitFor("the saved library", () => window.shows(allSounds));
  await window.click("Settings");
  await waitFor("the saved hotkey", () => window.shows("Ctrl+Alt+L"));
  console.log("ok: the library is still there after a restart");
  printStartTimes(appFolder);

  app.kill();
  await waitFor("the backend to close", () => !backendIsRunning(), 15);
  console.log("ok: a crash of the window closes the backend too");

  writeFileSync(path.join(appFolder, "data", "keep-running.txt"), "yes");
  app = startApp("--hidden");
  window = await connect();
  await waitFor("the library without a window", () => window.shows(allSounds));
  if (hasVisibleWindow()) throw new Error("The app started with a window");
  await openAgain();
  console.log("ok: started by Windows, the app has no window until it is opened");

  // The look through all folders after the start can find the first new sound. The second one only
  // appears this soon if Windows reported it: without reports, the next look is 3 minutes later.
  for (const count of [1, 2]) {
    writeSound(path.join(soundFolder, `New Sound ${count}.wav`), 2 + count);
    const copied = Date.now();
    await waitFor(`new sound ${count} to appear by itself`, () =>
      window.shows(`${sounds.length + count} sounds`),
    );
    console.log(`New sound ${count} appeared after ${Math.round((Date.now() - copied) / 1000)} seconds`);
  }
  await window.screenshot(path.join(screenshotFolder, "6-new-sounds.png"));
  console.log("ok: new sounds in a library folder appear by themselves");
  app.kill();
  await waitFor("the backend to close", () => !backendIsRunning(), 15);
} catch (error) {
  // Shows the reason on the job's page, not just in its log.
  console.log(`::error::${error.message.replaceAll("\n", "%0A")}`);
  console.log("The backend's log:", readFileSync(path.join(appFolder, "data/backend.log"), "utf8"));
  console.log("The window showed:", await window.evaluate("location.href + document.body.innerText"));
  console.log("The window in front:", titleInFront());
  await window.screenshot(path.join(screenshotFolder, "failed.png"));
  throw error;
}

const added = userFolders().filter((entry) => !before.has(entry));
console.log("New in the user's folders:", added);
if (added.some((entry) => /sample.?library|webview/i.test(entry))) {
  throw new Error("The app left files outside its own folder");
}
await waitFor("the app's folder to be deletable", () => {
  try {
    rmSync(appFolder, { recursive: true });
    return true;
  } catch {
    return false;
  }
});
console.log("ok: deleting the folder removes everything");
