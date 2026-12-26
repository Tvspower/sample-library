import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type {
  AnalysisStatus,
  Collection,
  FilterCounts,
  Import,
  RemovalPreview,
  Sample,
  SharedLibraryStatus,
} from "./api/client";
import { App } from "./App";
import { SmallWindow } from "./SmallWindow";
import { stubLayout } from "./stubLayout";

const openFolderWindow = vi.hoisted(() => vi.fn<() => Promise<string | null>>());
interface DropEvent {
  payload: { type: string; paths: string[] };
}
let dropOnWindow: (event: DropEvent) => void;
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (listener: typeof dropOnWindow) => {
      dropOnWindow = listener;
      return Promise.resolve(vi.fn());
    },
  }),
}));

const windowEvents = new Map<string, () => void>();
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    listen: (event: string, listener: () => void) => {
      windowEvents.set(event, listener);
      return Promise.resolve(vi.fn());
    },
  }),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: openFolderWindow }));

const HOTKEY = ["Ctrl+Shift+Space", true];
const played: string[] = [];
const requests: string[] = [];
const corrections: unknown[] = [];
const matches: unknown[] = [];
let samples: Sample[];
let collections: Collection[];
let collected: number[];
let flFolder: string | null;
let used: number[];
let packs: string[];
let removal: RemovalPreview;
let imports: Import[];
let analysis: AnalysisStatus;
let shared: SharedLibraryStatus;
let counts: FilterCounts;
let play: () => Promise<void>;
let lastPlayer: HTMLMediaElement;

function sample(id: number, filename: string, changes: Partial<Sample> = {}): Sample {
  const filepath = `D:\\Pack\\${filename}`;
  return {
    id,
    filename,
    filepath,
    is_online: false,
    duration_ms: 500,
    is_missing: false,
    analysis_status: "analyzed",
    category: null,
    sub_category: null,
    sample_type: "unknown",
    bpm: null,
    key: null,
    category_unsure: false,
    bpm_unsure: false,
    key_unsure: false,
    is_favorite: false,
    loudness: null,
    ...changes,
  };
}

function folder(changes: Partial<Import>): Import {
  return {
    id: 1,
    folder: "D:\\Pack",
    status: "finished",
    error: null,
    files_total: 10,
    files_done: 10,
    files_added: 10,
    files_failed: 0,
    ...changes,
  };
}

function respond(url: URL, init?: RequestInit): Response {
  const path = url.pathname;
  requests.push(path + url.search);
  if (path === "/api/samples" || path === "/api/samples/by-description") {
    const query = url.searchParams.get("q") ?? "";
    const offset = Number(url.searchParams.get("offset"));
    const limit = Number(url.searchParams.get("limit"));
    const categories = url.searchParams.getAll("category");
    const parts = url.searchParams.getAll("sub_category");
    const found = samples.filter(
      (item) =>
        item.filename.includes(query) &&
        (categories.length === 0 || categories.includes(item.category ?? "")) &&
        (!url.searchParams.has("key") || url.searchParams.get("key") === item.key) &&
        (!url.searchParams.has("bpm_min") ||
          (item.bpm ?? 0) >= Number(url.searchParams.get("bpm_min"))) &&
        (!url.searchParams.has("sample_type") ||
          url.searchParams.get("sample_type") === item.sample_type) &&
        (item.filepath ?? "").startsWith(url.searchParams.get("folder") ?? "") &&
        (!url.searchParams.has("on_this_computer") || !(item.is_online || item.is_missing)) &&
        (!url.searchParams.has("missing") || item.is_missing) &&
        (!url.searchParams.has("favorite") || item.is_favorite) &&
        (!url.searchParams.has("recently_used") || used.includes(item.id)) &&
        (!url.searchParams.has("collection") || collected.includes(item.id)) &&
        (!url.searchParams.has("untagged") || item.category === null) &&
        (parts.length === 0 || parts.includes(item.sub_category ?? "")),
    );
    return Response.json({ total: found.length, items: found.slice(offset, offset + limit) });
  }
  const similarTo = Number(/^\/api\/samples\/(\d+)\/similar$/.exec(path)?.[1]);
  if (similarTo === 3) {
    return Response.json({ detail: "This sound has not been analyzed yet." }, { status: 409 });
  }
  if (similarTo) {
    const items = samples.filter((item) => item.id !== similarTo).reverse();
    return Response.json({ total: items.length, items, not_analyzed: 4 });
  }
  const id = Number(/^\/api\/samples\/(\d+)$/.exec(path)?.[1]);
  if (id && init?.method === "DELETE") {
    if (id === 2) {
      return Response.json({ detail: "The file of this sound is still there." }, { status: 409 });
    }
    samples = samples.filter((item) => item.id !== id);
    return new Response(null, { status: 204 });
  }
  if (id) {
    const index = samples.findIndex((item) => item.id === id);
    if (init?.method === "PATCH") {
      const correction = JSON.parse(init.body as string) as Partial<Sample>;
      corrections.push(correction);
      if (correction.bpm === 999) return Response.json({ detail: "Too fast." }, { status: 422 });
      samples[index] = { ...samples[index], ...correction, category_unsure: false } as Sample;
    }
    return Response.json({
      ...samples[index],
      tags: ["dusty"],
      corrected: ["bpm"],
      collections: collected.includes(id) ? [1] : [],
    });
  }
  if (path === "/api/selection/correct" || path === "/api/selection/favorite") {
    const body = JSON.parse(init?.body as string) as {
      sample_ids: number[];
      favorite?: boolean;
      correction?: Partial<Sample>;
    };
    corrections.push(body);
    if (body.sample_ids.includes(99)) {
      return Response.json({ detail: "Some of these sounds are gone." }, { status: 404 });
    }
    if (body.favorite !== undefined) return new Response(null, { status: 204 });
    return Response.json(
      samples
        .filter(({ id }) => body.sample_ids.includes(id))
        .map((item) => ({ ...item, ...body.correction })),
    );
  }
  if (path === "/api/selection/collect") {
    const body = JSON.parse(init?.body as string) as { sample_ids: number[] };
    collected.push(...body.sample_ids);
    collections = collections.map((item) => ({ ...item, count: collected.length }));
    return new Response(null, { status: 204 });
  }
  if (path === "/api/selection/drags") return new Response(null, { status: 204 });
  if (path.endsWith("/matched")) {
    matches.push(JSON.parse(init?.body as string));
    if (path.includes("/2/")) {
      return Response.json({ detail: "The disk is full." }, { status: 422 });
    }
    return Response.json({ filepath: "D:\\Klank\\Matched by Klank\\1a\\loop - 110 BPM.wav" });
  }
  if (path.endsWith("/drags")) return new Response(null, { status: 204 });
  if (path.endsWith("/favorite")) {
    if (path.includes("/3/"))
      return Response.json({ detail: "The disk is full." }, { status: 500 });
    samples = samples.map((item) =>
      path.includes(`/${String(item.id)}/`)
        ? { ...item, is_favorite: init?.method === "PUT" }
        : item,
    );
    return new Response(null, { status: 204 });
  }
  if (path === "/api/collections" && init?.method === "POST") {
    const { name } = JSON.parse(init.body as string) as { name: string };
    if (collections.some((item) => item.name === name)) {
      return Response.json(
        { detail: "There already is a collection with that name." },
        { status: 409 },
      );
    }
    const created = { id: collections.length + 1, name, count: 0 };
    collections = [...collections, created];
    return Response.json(created, { status: 201 });
  }
  if (path === "/api/collections") return Response.json(collections);
  const inside = /^\/api\/collections\/1\/samples\/(\d+)$/.exec(path)?.[1];
  if (inside) {
    collected = collected.filter((other) => other !== Number(inside));
    if (init?.method === "PUT") collected.push(Number(inside));
    collections = collections.map((item) => ({ ...item, count: collected.length }));
    return new Response(null, { status: 204 });
  }
  if (path === "/api/collections/1") {
    if (init?.method === "DELETE") {
      collections = [];
      return new Response(null, { status: 204 });
    }
    collections = [
      { id: 1, count: collected.length, ...(JSON.parse(init?.body as string) as { name: string }) },
    ];
    return Response.json(collections[0]);
  }
  if (path === "/api/collections/1/credits") {
    const { folder, replace } = JSON.parse(init?.body as string) as {
      folder: string;
      replace: boolean;
    };
    if (folder === "D:\\Open in Excel") {
      return Response.json({ detail: "The credits could not be saved." }, { status: 400 });
    }
    if (folder === "D:\\Song" && !replace) {
      return Response.json({ detail: "There already are credits." }, { status: 409 });
    }
    return Response.json({
      text_file: `${folder}\\Night credits.txt`,
      excel_file: `${folder}\\Night credits.xlsx`,
      sounds_to_check: 2,
    });
  }
  if (path === "/api/fl-studio/folder") return Response.json({ folder: flFolder });
  if (path === "/api/fl-studio/copies") {
    const { folder } = JSON.parse(init?.body as string) as { folder: string };
    if (folder === "D:\\Locked") {
      return Response.json({ detail: "The folder could not be made." }, { status: 422 });
    }
    flFolder = folder;
    return Response.json({
      path: `${folder}\\Night`,
      copied: 1,
      already_there: 2,
      failed: [{ filename: "gone.wav", error: "The sound's file could not be found." }],
    });
  }
  if (path === "/api/samples/tag-counts") return Response.json([{ value: "warm", count: 1 }]);
  if (path === "/api/kits/new") {
    return Response.json({ pieces: [{ slot: "Kick", sample: samples[0] }] });
  }
  if (path === "/api/samples/counts") return Response.json(counts);
  if (path.endsWith("/waveform")) return new Response(new Uint8Array(200));
  if (path === "/api/samples/1/credits") {
    return Response.json([
      { title: "Big Kick", author: "Zoë", source_url: null, license_id: "CC-BY-4.0" },
    ]);
  }
  if (path.endsWith("/credits")) return Response.json([]);
  if (path.endsWith("/failures")) {
    return Response.json([{ filepath: "D:\\Pack\\broken.wav", error: "Not audio" }]);
  }
  if (path === "/api/folders") {
    const picked = url.searchParams.get("path");
    const names = picked === "D:\\Pack\\Drums" ? ["Kicks", "Snares"] : packs;
    const base = picked ?? "D:\\Pack";
    return Response.json({
      parents: picked ? [{ path: picked, name: picked.split("\\").at(-1) }] : [],
      folders: names.map((name) => ({ path: `${base}\\${name}`, name, count: 2 })),
    });
  }
  if (path === "/api/imports" && init?.method === "POST") {
    const body = JSON.parse(init.body as string) as { folder: string };
    if (body.folder === "D:\\Nowhere") {
      return Response.json({ detail: "Choose a folder that exists." }, { status: 422 });
    }
    imports = [folder({ folder: body.folder, files_failed: 1 })];
    samples = [sample(1, "new kick.wav")];
    return Response.json(imports[0]);
  }
  if (path === "/api/imports/1/removal") return Response.json(removal);
  if (path === "/api/imports/1" && init?.method === "DELETE") {
    if (removal.sounds === 9) {
      return Response.json({ detail: "Wait until the import has ended." }, { status: 409 });
    }
    imports = imports.filter(({ id }) => id !== 1);
    samples = [];
    return new Response(null, { status: 204 });
  }
  if (path === "/api/imports") return Response.json(imports);
  if (path === "/api/shared-library/makers") {
    return Response.json([
      { author: "Ann", license_id: "CC-BY-4.0", license_url: null, sounds: 1200 },
      { author: null, license_id: null, license_url: null, sounds: 1 },
    ]);
  }
  if (path === "/api/feedback") {
    const versions = `Klank ${String(url.searchParams.get("version"))}, Windows 11`;
    return Response.json({ versions, form: "https://form.test/a", github: "https://git.test/b" });
  }
  if (path === "/api/feedback/form") return new Response(null, { status: 204 });
  if (path === "/api/feedback/github") {
    return Response.json({ detail: "Your browser could not be opened." }, { status: 503 });
  }
  if (path.endsWith("/report")) return new Response(null, { status: 204 });
  if (path === "/api/shared-library") {
    if (init?.method === "PUT") shared = { ...shared, state: "adding", done: 2000, total: 80000 };
    if (init?.method === "DELETE") shared = { ...shared, state: "off", sounds: 0 };
    return Response.json(shared);
  }
  if (path.endsWith("/original")) {
    const index = samples.findIndex((item) => path.includes(`/${String(item.id)}/`));
    const filepath = "C:\\Music\\Klank\\online.wav";
    samples[index] = { ...samples[index], filepath, is_online: false } as Sample;
    return Response.json(samples[index]);
  }
  if (path.endsWith("/audio")) return new Response(new Uint8Array(1));
  if (path === "/api/analysis/pause") analysis = { ...analysis, state: "paused" };
  if (path === "/api/analysis/resume") analysis = { ...analysis, state: "running", error: null };
  if (path.startsWith("/api/analysis")) return Response.json(analysis);
  throw new Error(`Unexpected request: ${path}`);
}

beforeEach(() => {
  played.length = 0;
  requests.length = 0;
  corrections.length = 0;
  matches.length = 0;
  imports = [folder({})];
  collections = [];
  collected = [];
  shared = { state: "off", done: 0, total: 0, error: null, sounds: 0 };
  flFolder = null;
  used = [];
  packs = ["Bass", "Drums"];
  removal = { sounds: 1200, remembered: 12 };
  analysis = {
    state: "idle",
    has_tagger: true,
    tagger_size: 739_000_000,
    error: null,
    waiting: 0,
    analyzed: 0,
    failed: 0,
    downloaded_bytes: null,
    download_size: null,
  };
  counts = { category: [], untagged: 0, sample_type: [], key: [], license: [] };
  samples = ["kick a.wav", "kick b.wav", "snare.wav"].map((name, index) => sample(index + 1, name));
  play = () => Promise.resolve();
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: () => Promise.resolve(HOTKEY) });
  localStorage.clear();
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    Promise.resolve(respond(new URL(url, "http://127.0.0.1"), init)),
  );
  // jsdom has no layout, sound or canvas.
  stubLayout();
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(480);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(800);
  Element.prototype.scrollTo = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    played.push(this.getAttribute("src") ?? "");
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the app keeps its player to itself
    lastPlayer = this;
    return play();
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Presses the mouse on a row and moves it. */
function dragOut(row: Element) {
  fireEvent.pointerDown(row, { button: 0 });
  fireEvent.pointerMove(document.body, { buttons: 1, clientX: 30 });
}

function press(key: string, target: Element = document.body) {
  fireEvent.keyDown(target, { key });
}

function openSettings() {
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
}

function selectedName(): string | null | undefined {
  return within(screen.getByLabelText("Sounds"))
    .queryByRole("option", { selected: true })
    ?.querySelector("[title]")?.textContent;
}

test("the arrow keys move through the list and play each sound", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");

  press("ArrowDown");
  expect(selectedName()).toBe("kick a.wav");
  press("ArrowDown");
  press("ArrowUp");
  press("ArrowUp");

  expect(selectedName()).toBe("kick a.wav");
  expect(played).toEqual([1, 2, 1, 1].map((id) => `/api/samples/${String(id)}/audio`));
});

test("space replays, except while typing", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");
  press("ArrowDown");

  press(" ");
  expect(played).toHaveLength(2);
  press(" ", screen.getByLabelText("Search"));
  expect(played).toHaveLength(2);
});

/** Clicks a waveform that is 200 pixels wide and starts at 100. */
function clickWaveform(waveform: HTMLElement, x: number) {
  vi.spyOn(waveform, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 200, 30));
  fireEvent.mouseDown(waveform, { clientX: x });
}

test("clicking in a waveform plays the sound from there", async () => {
  samples = [sample(1, "loop.wav", { duration_ms: 8000 }), sample(2, "kick.wav")];
  // jsdom ignores the place in a sound.
  const place = vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set");
  render(<App />);
  const list = within(await screen.findByLabelText("Sounds"));

  clickWaveform(await list.findByTestId("waveform 1"), 250);
  expect(selectedName()).toBe("loop.wav");
  expect(place.mock.lastCall).toEqual([6]);
  const bar = within(screen.getByRole("contentinfo", { name: "Selected sound" }));
  clickWaveform(bar.getByTestId("waveform 1"), 150);
  expect(place.mock.lastCall).toEqual([2]);
  expect(played).toEqual(["/api/samples/1/audio", "/api/samples/1/audio"]);

  press(" ");
  expect(place.mock.lastCall).toEqual([0]);
  clickWaveform(list.getByTestId("waveform 1"), 200);
  press("ArrowDown");
  expect(selectedName()).toBe("kick.wav");
  expect(place.mock.lastCall).toEqual([0]);
  fireEvent.mouseDown(list.getByText("loop.wav"));
  expect(place.mock.lastCall).toEqual([0]);
});

test("the small window's bar has a waveform to play from", async () => {
  samples = [sample(1, "loop.wav", { duration_ms: 8000 })];
  const place = vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set");
  render(<SmallWindow />);
  await screen.findByText("loop.wav");
  press("ArrowDown");

  const bar = within(screen.getByRole("contentinfo", { name: "Selected sound" }));
  clickWaveform(bar.getByTestId("waveform 1"), 200);

  expect(place.mock.lastCall).toEqual([4]);
});

test("only the rows near the screen are drawn in a long list", async () => {
  samples = Array.from({ length: 5000 }, (_, index) => sample(index + 1, `${String(index)}.wav`));
  render(<App />);

  expect(await screen.findByText("5,000 sounds")).toBeTruthy();
  await screen.findByText("0.wav");
  expect(within(screen.getByLabelText("Sounds")).getAllByRole("option").length).toBeLessThan(40);
});

test("searching shows the matching sounds", async () => {
  render(<App />);
  await screen.findByText("snare.wav");

  fireEvent.change(screen.getByLabelText("Search"), { target: { value: "kick" } });

  expect(await screen.findByText("2 sounds")).toBeTruthy();
  expect(screen.queryByText("snare.wav")).toBeNull();
});

test("picking a kind in the sidebar shows only its sounds", async () => {
  samples = [
    sample(1, "kick.wav", { category: "Drums", sub_category: "Kick" }),
    sample(2, "snare.wav", { category: "Drums", sub_category: "Snare" }),
    sample(3, "rhodes.wav", { category: "Keys" }),
    sample(4, "nylon.wav", { category: "Guitar" }),
    sample(5, "unknown.wav"),
  ];
  counts.sample_type = [{ value: "unknown", count: 1205 }];
  counts.category = [
    { value: "Drums", count: 2, sub_categories: [{ value: "Kick", count: 1 }] },
    { value: "Keys", count: 1, sub_categories: [] },
    { value: "Guitar", count: 1, sub_categories: [] },
  ];
  render(<App />);
  const pick = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
  };
  const names = () =>
    within(screen.getByLabelText("Sounds"))
      .getAllByRole("option")
      .map((row) => row.querySelector("[title]")?.textContent);
  await screen.findByRole("button", { name: "Every kind 1,205" });
  await screen.findByText("5 sounds");

  pick("Drums 2");
  await screen.findByText("kick.wav");
  expect(names()).toEqual(["kick.wav", "snare.wav"]);
  pick("Kick 1");
  await screen.findByText("kick.wav");
  expect(names()).toEqual(["kick.wav"]);

  pick("Instruments 2");
  await screen.findByText("rhodes.wav");
  expect(names()).toEqual(["rhodes.wav", "nylon.wav"]);
  pick("Guitar 1");
  await screen.findByText("nylon.wav");
  expect(names()).toEqual(["nylon.wav"]);

  pick("Every kind 1,205");
  expect(await screen.findByText("5 sounds")).toBeTruthy();
});

test("space replays after browsing, even when a kind was clicked before", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");
  const every = screen.getByRole("button", { name: /Every kind/ });
  every.focus();

  press("ArrowDown", every);
  press(" ", document.activeElement ?? every);

  expect(played).toHaveLength(2);
});

test("the filters in the sentence narrow the list until they are cleared", async () => {
  samples = [
    sample(1, "slow.wav", { key: "A minor", bpm: 80 }),
    sample(2, "fast.wav", { key: "A minor", bpm: 140 }),
    sample(3, "other.wav", { key: "C major", bpm: 140 }),
  ];
  counts.key = [{ value: "A minor", count: 2 }];
  render(<App />);
  await within(await screen.findByLabelText("Key")).findByRole("option", { name: "A minor" });

  fireEvent.change(screen.getByLabelText("Key"), { target: { value: "A minor" } });
  await screen.findByText("2 sounds");
  fireEvent.change(screen.getByLabelText("Lowest BPM"), { target: { value: "120" } });
  await screen.findByText("1 sound");
  expect(screen.getByText("fast.wav")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  expect(await screen.findByText("3 sounds")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Clear all" })).toBeNull();
});

test("typing sends one search, after a pause", async () => {
  render(<App />);
  await screen.findByText("snare.wav");

  for (const value of ["k", "ki", "kick"]) {
    fireEvent.change(screen.getByLabelText("Search"), { target: { value } });
  }
  await screen.findByText("2 sounds");

  const searches = requests.filter((request) => /^\/api\/samples\?.*q=/.test(request));
  expect(searches).toEqual(["/api/samples?q=kick&limit=100&offset=0"]);
});

test("enter sorts by the description, and typing searches names again", async () => {
  render(<App />);
  const box = await screen.findByLabelText("Search");
  await screen.findByText("snare.wav");

  fireEvent.change(box, { target: { value: "dusty snare" } });
  press("Enter", box);
  await screen.findByText("3 sounds, best matches for “dusty snare” first");
  expect(requests).toContain(
    "/api/samples/by-description?description=dusty+snare&limit=100&offset=0",
  );

  fireEvent.change(box, { target: { value: "snare" } });
  expect(await screen.findByText("1 sound")).toBeTruthy();
});

test("when nothing matches, removing a filter that helps is suggested", async () => {
  samples = [sample(1, "kick.wav", { key: "C major" })];
  counts.key = [{ value: "A minor", count: 1 }];
  render(<App />);
  // The project's key has the same option before the counts are here.
  await within(await screen.findByLabelText("Key")).findByRole("option", { name: "A minor" });

  fireEvent.change(screen.getByLabelText("Search"), { target: { value: "kick" } });
  // The search starts after a pause, and would replace a suggestion that is already here.
  await waitFor(() => {
    expect(requests.some((request) => request.includes("q=kick"))).toBe(true);
  });
  fireEvent.change(screen.getByLabelText("Key"), { target: { value: "A minor" } });
  const suggestion = await screen.findByRole("button", {
    name: "Key: A minor Remove, and see 1 sound",
  });
  // Without the search, the key alone still matches nothing.
  expect(screen.queryByText("Search: kick")).toBeNull();

  fireEvent.click(suggestion);
  expect(await screen.findByText("kick.wav")).toBeTruthy();
});

test("a description that no name has can be searched for with a button", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");
  fireEvent.change(screen.getByLabelText("Search"), { target: { value: "dusty vinyl" } });

  fireEvent.click(
    await screen.findByRole("button", { name: "Search by description or press Enter" }),
  );

  expect(await screen.findByText(/best matches for “dusty vinyl” first/)).toBeTruthy();
  expect(screen.getByText("kick a.wav")).toBeTruthy();
});

test("the button to search by description is not there for a description or without words", async () => {
  samples = [sample(1, "kick.wav", { key: "C major" })];
  counts.key = [{ value: "A minor", count: 1 }];
  render(<App />);
  await within(await screen.findByLabelText("Key")).findByRole("option", { name: "A minor" });
  fireEvent.change(screen.getByLabelText("Key"), { target: { value: "A minor" } });
  await screen.findByText("No sound matches all of this");
  expect(screen.queryByRole("button", { name: /Search by description/ })).toBeNull();

  fireEvent.change(screen.getByLabelText("Search"), { target: { value: "dusty" } });
  fireEvent.click(await screen.findByRole("button", { name: /Search by description/ }));
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: /Search by description/ })).toBeNull();
  });
  expect(screen.getByText("No sound matches all of this")).toBeTruthy();
});

test("the keyboard reaches the search box, the menus and the list", async () => {
  render(<App />);
  await screen.findByText("snare.wav");
  const box = screen.getByLabelText("Search");

  press("/");
  expect(document.activeElement).toBe(box);
  press("Escape", box);
  expect(document.activeElement).toBe(screen.getByLabelText("Sounds"));
  fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
  expect(document.activeElement).toBe(box);

  press("ArrowDown", screen.getByLabelText("Key"));
  expect(played).toEqual([]);
});

test("longer sounds have wider waveforms, on one scale for the whole list", async () => {
  samples = [200, 1000, 2000, 30_000, 90_000].map((duration_ms, index) =>
    sample(index + 1, `${String(duration_ms)}.wav`, { duration_ms }),
  );
  render(<App />);
  const width = (name: string) => {
    const waveform = screen.getByText(name).closest("[role=option]")?.querySelector("canvas");
    return parseFloat(waveform?.closest<HTMLElement>("[style]")?.style.width ?? "");
  };
  await screen.findByText("200.wav");

  expect(width("200.wav")).toBeGreaterThan(0);
  expect(width("1000.wav")).toBeLessThan(width("2000.wav"));
  expect([width("30000.wav"), width("90000.wav")]).toEqual([100, 100]);
});

test("a wrong tempo and tags can be corrected, and only the changes are sent", async () => {
  samples = [
    sample(1, "guitar.wav", { category: "Guitar", bpm: 184, key: "A minor", bpm_unsure: true }),
  ];
  render(<App />);
  await screen.findByText("184?");
  press("ArrowDown");
  fireEvent.click(await screen.findByRole("button", { name: "Edit tags" }));

  fireEvent.click(await screen.findByRole("button", { name: "Half" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove tag dusty" }));
  fireEvent.click(screen.getByRole("button", { name: "Add tag warm" }));
  fireEvent.change(screen.getByLabelText("New tag"), { target: { value: " lo-fi " } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => {
    expect(screen.queryByRole("region", { name: "Edit tags" })).toBeNull();
  });
  expect(corrections).toEqual([{ bpm: 92, add_tags: ["warm", "lo-fi"], remove_tags: ["dusty"] }]);
  expect(await screen.findByText(/^92/)).toBeTruthy();
  expect(selectedName()).toBe("guitar.wav");
});

test("a refused correction says why, and Esc closes the editor without saving", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");
  press("ArrowDown");
  fireEvent.click(await screen.findByRole("button", { name: "Edit tags" }));
  const editor = within(await screen.findByRole("region", { name: "Edit tags" }));

  fireEvent.change(await editor.findByLabelText("BPM"), { target: { value: "fast" } });
  expect(editor.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  fireEvent.change(editor.getByLabelText("BPM"), { target: { value: "999" } });
  fireEvent.click(editor.getByRole("button", { name: "Save" }));
  await editor.findByText("Too fast.");

  press("ArrowDown", editor.getByLabelText("BPM"));
  expect(selectedName()).toBe("kick a.wav");
  press("Escape", editor.getByLabelText("BPM"));
  expect(screen.queryByRole("region", { name: "Edit tags" })).toBeNull();
});

test("an unsure kind is marked until the user confirms it", async () => {
  samples = [sample(1, "x.wav", { category: "Drums", sub_category: "Tom", category_unsure: true })];
  render(<App />);
  await screen.findByText("Tom?");
  press("ArrowDown");

  fireEvent.click(await screen.findByRole("button", { name: "Yes, it is" }));

  await waitFor(() => {
    expect(screen.queryByText("Tom?")).toBeNull();
  });
  expect(corrections).toEqual([{ category: "Drums", sub_category: "Tom" }]);
});

test("a sound without a kind says why, and they can be listed on their own", async () => {
  counts.untagged = 3;
  samples = [
    sample(1, "a.wav", { analysis_status: "pending" }),
    sample(2, "b.wav"),
    sample(3, "c.wav", { analysis_status: "failed" }),
    sample(4, "d.wav", { category: "Vocals", analysis_status: "pending" }),
  ];
  render(<App />);
  expect((await screen.findByText("Waiting")).closest("[role=option]")?.textContent).toContain(
    "a.wav",
  );
  expect(screen.getByText("Unsure")).toBeTruthy();
  expect(screen.getByText("Unreadable")).toBeTruthy();

  fireEvent.click(await screen.findByRole("button", { name: "Not tagged 3" }));
  await waitFor(() => {
    expect(screen.queryByText("d.wav")).toBeNull();
  });
  await screen.findByText("a.wav");
  press("ArrowDown");
  await screen.findByText("This sound is still waiting to be tagged.");
  press("ArrowDown");
  await screen.findByText(/^The tagger was not sure/);
});

test("dragging a sound in the desktop app drags its original file", async () => {
  const invoke = vi.fn<(command: string, args: { item: string[] }) => Promise<unknown>>();
  invoke.mockResolvedValue(HOTKEY);
  let sendToChannel: (message: unknown) => void = vi.fn();
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke,
    transformCallback: (callback: typeof sendToChannel) => {
      sendToChannel = callback;
      return 1;
    },
  });
  const endDrag = (result: string) => {
    act(() => {
      sendToChannel({ index: 0, message: { result } });
    });
  };
  const remembered = () => requests.filter((request) => request.endsWith("/drags"));
  samples = [sample(1, "kick.wav"), sample(2, "gone.wav", { is_missing: true })];
  render(<App />);
  const row = (await screen.findByText("kick.wav")).closest("[role=option]");
  if (!row) throw new Error("The sound has no row");

  invoke.mockResolvedValueOnce(undefined);
  dragOut(row);
  expect(invoke.mock.lastCall?.[0]).toBe("plugin:drag|start_drag");
  expect(invoke.mock.lastCall?.[1].item).toEqual(["D:\\Pack\\kick.wav"]);

  endDrag("Dropped");
  expect(remembered()).toEqual(["/api/samples/1/drags"]);

  invoke.mockResolvedValueOnce(undefined);
  dragOut(row);
  endDrag("Cancel");
  expect(remembered()).toHaveLength(1);

  // Letting go over this window is not a request to import the sound, and does not use it.
  invoke.mockResolvedValueOnce(undefined);
  dragOut(row);
  act(() => {
    dropOnWindow({ payload: { type: "enter", paths: ["D:\\Pack\\kick.wav"] } });
  });
  expect(screen.queryByText("Drop the folder to add its sounds")).toBeNull();
  act(() => {
    dropOnWindow({ payload: { type: "drop", paths: ["D:\\Pack\\kick.wav"] } });
  });
  endDrag("Dropped");
  expect(remembered()).toHaveLength(1);

  invoke.mockRejectedValueOnce("no such file");
  dragOut(row);
  expect(await screen.findByText("The sound could not be dragged: no such file")).toBeTruthy();

  invoke.mockClear();
  dragOut(screen.getByText("gone.wav"));
  expect(invoke).not.toHaveBeenCalled();
});

test("a drag takes the pressed sound, even when something else is under the mouse by then", async () => {
  vi.stubGlobal("isTauri", true);
  const invoke = vi.fn<(command: string, args: { item: string[] }) => Promise<unknown>>();
  invoke.mockResolvedValue(HOTKEY);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke, transformCallback: () => 1 });
  render(<App />);
  const row = await screen.findByText("snare.wav");
  invoke.mockClear();

  // A click whose release was missed, and a hand that shakes a little.
  fireEvent.pointerDown(row, { button: 0, clientX: 50, clientY: 600 });
  fireEvent.pointerMove(row, { buttons: 0, clientX: 90, clientY: 600 });
  fireEvent.pointerDown(row, { button: 0, clientX: 50, clientY: 600 });
  fireEvent.pointerMove(row, { buttons: 1, clientX: 52, clientY: 601 });
  expect(invoke).not.toHaveBeenCalled();

  fireEvent.pointerMove(document.body, { buttons: 1, clientX: 60, clientY: 601 });
  fireEvent.pointerMove(document.body, { buttons: 1, clientX: 90, clientY: 601 });
  expect(invoke).toHaveBeenCalledOnce();
  expect(invoke.mock.lastCall?.[1].item).toEqual([expect.stringContaining("snare.wav")]);
});

test.each([
  ["full", App],
  ["small", SmallWindow],
])("dragging a sound out of the %s window stops it", async (_, Window) => {
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: () => Promise.resolve(HOTKEY),
    transformCallback: () => 1,
  });
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause");
  render(<Window />);
  const row = await screen.findByText("kick a.wav");

  fireEvent.mouseDown(row);
  expect(played).toEqual(["/api/samples/1/audio"]);
  expect(pause).not.toHaveBeenCalled();
  dragOut(row);
  expect(pause).toHaveBeenCalledOnce();
});

test("the selected sound shows its credit, or that its license is unknown", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");

  press("ArrowDown");
  expect(await screen.findByText("“Big Kick” by Zoë, CC-BY-4.0")).toBeTruthy();
  press("ArrowDown");
  expect(await screen.findByText("License unknown")).toBeTruthy();
});

test("Esc stops the sound, also while typing, and keeps the place in the list", async () => {
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause");
  render(<App />);
  await screen.findByText("kick a.wav");
  press("ArrowDown");
  expect(pause).not.toHaveBeenCalled();

  press("Escape");
  expect(pause).toHaveBeenCalledTimes(1);
  press("Escape", screen.getByLabelText("Search"));
  expect(pause).toHaveBeenCalledTimes(2);
  expect(played).toHaveLength(1);

  press("ArrowDown");
  expect(selectedName()).toBe("kick b.wav");
  expect(played).toHaveLength(2);
});

test("a missing file is marked and not played", async () => {
  samples = [sample(1, "gone.wav", { is_missing: true })];
  render(<App />);
  await screen.findByText("File missing");

  press("ArrowDown");

  expect(selectedName()).toBe("gone.wav");
  expect(played).toEqual([]);
});

test("loud sounds are turned down, and quiet ones play as they are", async () => {
  samples = [
    sample(1, "loud.wav", { loudness: -8 }),
    sample(2, "quiet.wav", { loudness: -30 }),
    sample(3, "unknown.wav"),
  ];
  const volumes: number[] = [];
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    volumes.push(Math.round(this.volume * 100));
    return Promise.resolve();
  });
  render(<App />);
  await screen.findByText("loud.wav");

  press("ArrowDown");
  press("ArrowDown");
  press("ArrowDown");

  expect(volumes).toEqual([32, 100, 50]);
});

test("the preview volume is set in the settings, and other sounds stay as even", async () => {
  samples = [sample(1, "loud.wav", { loudness: -12 }), sample(2, "quiet.wav", { loudness: -30 })];
  const { unmount } = render(<App />);
  await screen.findByText("loud.wav");
  openSettings();
  fireEvent.change(screen.getByLabelText("Preview volume"), { target: { value: "50" } });
  press("Escape");
  await screen.findByText("loud.wav");

  press("ArrowDown");
  expect(lastPlayer.volume).toBeCloseTo(0.125, 2);
  press("ArrowDown");
  expect(lastPlayer.volume).toBeCloseTo(0.25, 2);

  unmount();
  render(<App />);
  await screen.findByText("loud.wav");
  openSettings();
  expect(screen.getByLabelText<HTMLInputElement>("Preview volume").value).toBe("50");
});

test("loops repeat until that is turned off, and one-shots never do", async () => {
  samples = [
    sample(1, "loop.wav", { sample_type: "loop" }),
    sample(2, "kick.wav", { sample_type: "one_shot" }),
  ];
  render(<App />);
  await screen.findByText("loop.wav");
  press("ArrowDown");
  expect(lastPlayer.loop).toBe(true);
  press("ArrowDown");
  expect(lastPlayer.loop).toBe(false);

  openSettings();
  fireEvent.click(screen.getByRole("switch", { name: "Repeat loops" }));
  press("Escape");
  await screen.findByText("loop.wav");
  press("ArrowDown");
  expect(lastPlayer.loop).toBe(false);
});

test("a sound playing in the small window follows the settings of the full window", async () => {
  samples = [sample(1, "loop.wav", { sample_type: "loop", loudness: -30 })];
  render(<SmallWindow />);
  await screen.findByText("loop.wav");
  press("ArrowDown");
  expect([lastPlayer.volume, lastPlayer.loop]).toEqual([1, true]);

  localStorage.setItem("preview volume", "0");
  localStorage.setItem("repeat loops", "false");
  act(() => {
    window.dispatchEvent(new StorageEvent("storage"));
  });
  expect([lastPlayer.volume, lastPlayer.loop]).toEqual([0, false]);
});

test("starting a sound in one window stops the sound in the other", async () => {
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause");
  const full = within(render(<App />).container);
  const small = within(render(<SmallWindow />).container);
  fireEvent.mouseDown(await full.findByText("kick a.wav"));
  const inFull = lastPlayer;

  fireEvent.mouseDown(await small.findByText("snare.wav"));
  const inSmall = lastPlayer;
  await waitFor(() => {
    expect(pause.mock.contexts).toEqual([inFull]);
  });

  fireEvent.mouseDown(full.getByText("kick b.wav"));
  await waitFor(() => {
    expect(pause.mock.contexts).toEqual([inFull, inSmall]);
  });
});

test("missing sounds can be listed and found again in another folder", async () => {
  samples = [sample(1, "gone.wav", { is_missing: true }), sample(2, "kick.wav")];
  render(<App />);
  expect(await screen.findByText("1 sound is not where it used to be")).toBeTruthy();

  fireEvent.click(screen.getByText("Show them"));
  await screen.findByText("1 sound");
  expect(screen.queryByText("kick.wav")).toBeNull();

  const notice = within(screen.getByLabelText("Missing files"));
  fireEvent.change(notice.getByLabelText("Folder to import"), { target: { value: "D:\\New" } });
  fireEvent.click(notice.getByRole("button", { name: "Add" }));
  expect(await screen.findByText("Every sound is where it should be")).toBeTruthy();

  fireEvent.click(screen.getByText("Back to all sounds"));
  expect(await screen.findByText("new kick.wav")).toBeTruthy();
  expect(screen.queryByLabelText("Missing files")).toBeNull();
});

test("a missing sound is removed after asking, unless its file is back", async () => {
  samples = [
    sample(1, "gone.wav", { is_missing: true }),
    sample(2, "back.wav", { is_missing: true }),
    sample(3, "kick.wav"),
  ];
  render(<App />);
  fireEvent.mouseDown(await screen.findByText("back.wav"));
  fireEvent.click(screen.getByText("Remove from library"));
  fireEvent.click(screen.getByText("Remove it"));
  expect(await screen.findByText("The file of this sound is still there.")).toBeTruthy();

  fireEvent.mouseDown(screen.getByText("gone.wav"));
  fireEvent.click(screen.getByText("Remove from library"));
  fireEvent.click(screen.getByText("Keep it"));
  expect(samples).toHaveLength(3);
  fireEvent.click(screen.getByText("Remove from library"));
  fireEvent.click(screen.getByText("Remove it"));
  expect(await screen.findByText("2 sounds")).toBeTruthy();
  expect(screen.queryByText("gone.wav")).toBeNull();
  expect(screen.getByText("1 sound is not where it used to be")).toBeTruthy();
});

test("says when a sound cannot be played, but not when the next one interrupts it", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");

  play = () => Promise.reject(new DOMException("", "AbortError"));
  press("ArrowDown");
  await screen.findByText("“Big Kick” by Zoë, CC-BY-4.0");
  expect(screen.queryByText("This sound could not be played.")).toBeNull();

  play = () => Promise.reject(new DOMException("", "NotSupportedError"));
  press("ArrowDown");
  expect(await screen.findByText("This sound could not be played.")).toBeTruthy();
});

test("the button in the bar plays the selected sound, and stops it", async () => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    this.dispatchEvent(new Event("pause"));
  });
  render(<App />);
  await screen.findByText("kick a.wav");

  press("ArrowDown");
  fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
  fireEvent.click(await screen.findByRole("button", { name: "Play" }));

  expect(await screen.findByRole("button", { name: "Stop" })).toBeTruthy();
});

test("importing a pasted path shows its new sounds and its problems", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");
  openSettings();

  fireEvent.change(screen.getByLabelText("Folder to import"), { target: { value: '"D:\\New"' } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));

  expect(await screen.findByText("1 file could not be added. See Settings.")).toBeTruthy();
  const panel = within(screen.getByRole("region", { name: "Sound folders" }));
  expect(panel.getByTitle("D:\\New")).toBeTruthy();
  const problems = panel.getByText("1 problem").closest("details");
  if (problems) problems.open = true;
  expect(await panel.findByText("D:\\Pack\\broken.wav: Not audio")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(await screen.findByText("new kick.wav")).toBeTruthy();
});

test("the desktop app imports the folder chosen in the Windows folder window", async () => {
  vi.stubGlobal("isTauri", true);
  render(<App />);
  await screen.findByText("kick a.wav");
  openSettings();
  const button = screen.getByRole("button", { name: "Add a folder" });

  openFolderWindow.mockResolvedValueOnce(null);
  fireEvent.click(button);
  await waitFor(() => {
    expect(openFolderWindow).toHaveBeenCalled();
  });
  expect(screen.getByTitle("D:\\Pack")).toBeTruthy();

  openFolderWindow.mockResolvedValueOnce("D:\\Drums");
  fireEvent.click(button);
  expect(await screen.findByTitle("D:\\Drums")).toBeTruthy();
});

test("a folder that does not exist shows why it was refused", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");
  openSettings();

  fireEvent.change(screen.getByLabelText("Folder to import"), { target: { value: "D:\\Nowhere" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));

  expect((await screen.findByRole("alert")).textContent).toBe("Choose a folder that exists.");
});

test("progress updates until the import ends, and a stopped one can continue", async () => {
  imports = [folder({ status: "running", files_done: 4, files_added: 4 })];
  render(<App />);
  expect(await screen.findByText("Adding D:\\Pack")).toBeTruthy();
  expect(screen.getByText("Files checked: 4 of 10")).toBeTruthy();
  openSettings();
  expect(screen.getByText("4 of 10 files")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();

  imports = [folder({ status: "stopped", files_done: 6 })];

  await waitFor(() => screen.getByText("Stopped at 6 of 10 files"), { timeout: 2000 });
  expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
  press("Escape");
  expect(await screen.findByText("kick a.wav")).toBeTruthy();
  expect(screen.queryByText("Adding D:\\Pack")).toBeNull();
});

test("tags appear in the list while sounds are analyzed, and the selection stays", async () => {
  analysis = { ...analysis, state: "running", waiting: 1200 };
  render(<App />);
  await screen.findByText("Tagging sounds: 0 of 1,200 sounds");
  await screen.findByText("kick a.wav");
  press("ArrowDown");

  samples[0] = sample(1, "kick a.wav", {
    category: "Drums",
    sub_category: "Full Loop",
    sample_type: "loop",
    bpm: 87.04,
    key: "A minor",
  });
  analysis = { ...analysis, waiting: 1150, analyzed: 49, failed: 1 };

  const row = within(
    within(screen.getByLabelText("Sounds")).getByRole("option", { selected: true }),
  );
  await row.findByText("Full Loop", {}, { timeout: 2000 });
  expect(row.getByText("87")).toBeTruthy();
  expect(row.getByText("A min")).toBeTruthy();
  expect(selectedName()).toBe("kick a.wav");
  expect(played).toHaveLength(1);
  expect(screen.getByText("Tagging sounds: 50 of 1,200 sounds, 1 could not be read")).toBeTruthy();
});

test("tagging can be paused and resumed", async () => {
  analysis = { ...analysis, state: "running", waiting: 5, analyzed: 5 };
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
  await screen.findByText("Tagging paused at 5 of 10 sounds");
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));

  expect(await screen.findByRole("button", { name: "Pause" })).toBeTruthy();
});

test("shows the model download, and why tagging stopped", async () => {
  analysis = {
    ...analysis,
    state: "running",
    waiting: 5,
    downloaded_bytes: 12_000_000,
    download_size: 600_000_000,
  };
  render(<App />);
  await screen.findByText("Downloading the tagger, only this once: 12 of 600 MB");

  analysis = { ...analysis, state: "failed", error: "No internet.", downloaded_bytes: null };

  await screen.findByText("Tagging stopped: No internet.", {}, { timeout: 2000 });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Tagging sounds: 0 of 5 sounds")).toBeTruthy();
});

test.each(["idle", "paused"] as const)(
  "no tagging line when %s with nothing to tag",
  async (state) => {
    analysis = { ...analysis, state };
    render(<App />);
    await screen.findByText("kick a.wav");
    expect(screen.queryByLabelText("Tagging")).toBeNull();
  },
);

describe("when the backend found sounds by itself", () => {
  const numbered = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) =>
      sample(from + index, `sound ${String(from + index)}.wav`),
    );
  const nextPoll = () => act(() => vi.advanceTimersByTimeAsync(3000));

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    imports = [folder({})];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("they appear in the list, and the selected sound stays selected", async () => {
    render(<App />);
    fireEvent.mouseDown(await screen.findByText("kick a.wav"));
    samples = [...numbered(1000, 250), ...samples];
    imports = [folder({ files_total: 260, files_added: 260 })];
    await nextPoll();

    expect(await screen.findByText("253 sounds")).toBeTruthy();
    expect(screen.getByText("sound 1000.wav")).toBeTruthy();
    const bar = within(screen.getByLabelText("Selected sound"));
    expect(bar.getByText("kick a.wav")).toBeTruthy();
    expect(played).toHaveLength(1);
  });

  test("the list stays where it was scrolled to", async () => {
    samples = numbered(1000, 90);
    render(<App />);
    await screen.findByText("sound 1000.wav");
    const list = screen.getByLabelText("Sounds");
    list.scrollTop = 20 * 42 + 10;
    fireEvent.scroll(list);
    samples = [...numbered(1, 3), ...samples];
    imports = [folder({ files_total: 13, files_added: 13 })];
    await nextPoll();

    expect(await screen.findByText("93 sounds")).toBeTruthy();
    expect(list.scrollTop).toBe(23 * 42 + 10);
  });

  test("a selected sound that left the list is no longer selected", async () => {
    render(<App />);
    fireEvent.mouseDown(await screen.findByText("kick a.wav"));
    samples = samples.filter(({ filename }) => filename !== "kick a.wav");
    imports = [folder({ files_total: 9 })];
    await nextPoll();

    expect(await screen.findByText("2 sounds")).toBeTruthy();
    expect(screen.queryByLabelText("Selected sound")).toBeNull();
  });
});

test("the full window stops its sound when it is hidden", async () => {
  vi.stubGlobal("isTauri", true);
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause");
  render(<App />);
  fireEvent.mouseDown(await screen.findByText("kick a.wav"));
  windowEvents.get("hidden")?.();
  expect(pause).toHaveBeenCalledTimes(1);
});

test("the settings say whether Klank keeps running and starts with Windows", async () => {
  vi.stubGlobal("isTauri", true);
  const calls: unknown[][] = [];
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: (command: string, args: unknown) => {
      if (command === "keeps_running") return Promise.resolve(true);
      if (command === "starts_with_windows") return Promise.resolve(false);
      if (command.startsWith("set_")) calls.push([command, args]);
      if (command === "set_start_with_windows") return Promise.reject(new Error("Not allowed."));
      return Promise.resolve(HOTKEY);
    },
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
  const keep = await screen.findByRole("switch", { name: "Keep running when I close the window" });
  const start = await screen.findByRole("switch", { name: "Start Klank with Windows" });
  expect([keep.ariaChecked, start.ariaChecked]).toEqual(["true", "false"]);

  fireEvent.click(keep);
  await waitFor(() => {
    expect(keep.ariaChecked).toBe("false");
  });
  fireEvent.click(start);
  expect(await screen.findByText("Not allowed.")).toBeTruthy();
  expect(start.ariaChecked).toBe("false");
  expect(calls).toEqual([
    ["set_keep_running", { keep: false }],
    ["set_start_with_windows", { start: true }],
  ]);
});

test("find similar lists the closest sounds, and goes back", async () => {
  render(<App />);
  fireEvent.mouseDown(await screen.findByText("kick a.wav"));
  fireEvent.click(screen.getByText("Find similar"));

  expect(
    await screen.findByText("2 sounds, the closest first. 4 more could not be compared yet."),
  ).toBeTruthy();
  expect(screen.getAllByRole("option", { name: /wav/ }).map((row) => row.textContent)).toEqual([
    expect.stringContaining("snare.wav"),
    expect.stringContaining("kick b.wav"),
  ]);

  fireEvent.click(screen.getByText("Back to the list"));
  expect(await screen.findByText("3 sounds")).toBeTruthy();
});

test("typing a search leaves the similar sounds", async () => {
  render(<App />);
  fireEvent.mouseDown(await screen.findByText("kick a.wav"));
  fireEvent.click(screen.getByText("Find similar"));
  await screen.findByText("Back to the list");
  fireEvent.change(screen.getByLabelText("Search"), { target: { value: "snare" } });

  expect(await screen.findByText("1 sound")).toBeTruthy();
  expect(screen.queryByText("Back to the list")).toBeNull();
});

test("the list stays when a sound cannot be compared yet", async () => {
  render(<App />);
  fireEvent.mouseDown(await screen.findByText("snare.wav"));
  fireEvent.click(screen.getByText("Find similar"));

  expect(await screen.findByText(/This sound has not been analyzed yet/)).toBeTruthy();
  expect(screen.getByText("kick a.wav")).toBeTruthy();
});

test("hearts keep a sound under favorites, without playing it", async () => {
  render(<App />);
  const heart = await screen.findByLabelText("Favorite kick b.wav");
  fireEvent.mouseDown(heart);
  fireEvent.click(heart);
  await waitFor(() => {
    expect(heart.getAttribute("aria-pressed")).toBe("true");
  });
  expect(played).toEqual([]);

  fireEvent.click(screen.getByText("Favorites"));
  expect(await screen.findByText("1 sound")).toBeTruthy();
  expect(screen.getByText("kick b.wav")).toBeTruthy();
});

test("a favorite that cannot be saved says why", async () => {
  render(<App />);
  const heart = await screen.findByLabelText("Favorite snare.wav");
  fireEvent.click(heart);

  expect(await screen.findByText(/The disk is full/)).toBeTruthy();
  expect(heart.getAttribute("aria-pressed")).toBe("false");
});

test("collect puts a sound in a new collection, and takes it out", async () => {
  render(<App />);
  fireEvent.mouseDown(await screen.findByText("kick a.wav"));
  fireEvent.click(screen.getByText("Collect"));
  fireEvent.change(await screen.findByLabelText("New collection"), { target: { value: "Night" } });
  fireEvent.click(screen.getByText("Create"));

  const box = await screen.findByLabelText<HTMLInputElement>("Night");
  await waitFor(() => {
    expect(box.checked).toBe(true);
  });
  expect(collected).toEqual([1]);
  fireEvent.click(box);
  await waitFor(() => {
    expect(box.checked).toBe(false);
  });
  expect(collected).toEqual([]);

  press("Escape");
  expect(screen.queryByLabelText("Add to collection")).toBeNull();
});

test("collections can be made, renamed and deleted", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");
  fireEvent.click(screen.getByText("Collections"));
  fireEvent.click(await screen.findByText("+ New collection"));
  fireEvent.change(screen.getByLabelText("Name of the new collection"), {
    target: { value: "Night" },
  });
  fireEvent.click(screen.getByText("Create"));
  expect(await screen.findByRole("heading", { name: "Night" })).toBeTruthy();
  expect(await screen.findByText(/Nothing here yet/)).toBeTruthy();

  fireEvent.click(screen.getByText("Rename"));
  fireEvent.change(screen.getByLabelText("New name"), { target: { value: "Late" } });
  fireEvent.click(screen.getByText("Save"));
  expect(await screen.findByRole("heading", { name: "Late" })).toBeTruthy();

  fireEvent.click(screen.getByText("Delete"));
  fireEvent.click(screen.getByText("Delete the collection"));
  expect(await screen.findByText(/Make your first one/)).toBeTruthy();
  fireEvent.click(screen.getByText("All sounds"));
  expect(await screen.findByText("3 sounds")).toBeTruthy();
});

test("a used collection name is refused", async () => {
  collections = [{ id: 1, name: "Night", count: 0 }];
  render(<App />);
  await screen.findByText("kick a.wav");
  fireEvent.click(screen.getByText("Collections"));
  fireEvent.click(await screen.findByText("+ New collection"));
  fireEvent.change(screen.getByLabelText("Name of the new collection"), {
    target: { value: "Night" },
  });
  fireEvent.click(screen.getByText("Create"));

  expect(await screen.findByText("There already is a collection with that name.")).toBeTruthy();
});

test("says so when the backend cannot be reached", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  render(<App />);
  expect(await screen.findByText("Your library did not open")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("The backend is not running.");
});

test("the error details can be copied, and trying again opens the library", async () => {
  const working = fetch;
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue();
  vi.stubGlobal("navigator", { userAgent: "Test", clipboard: { writeText } });
  render(<App />);
  fireEvent.click(await screen.findByText("Copy error details"));
  expect(await screen.findByText("Copied.")).toBeTruthy();
  expect(writeText.mock.calls[0]?.[0]).toContain("The backend is not running.");
  expect(writeText.mock.calls[0]?.[0]).toContain("https://docs.google.com/forms/");

  vi.stubGlobal("fetch", working);
  fireEvent.click(screen.getByText("Try again"));
  expect(await screen.findByText("kick a.wav")).toBeTruthy();
});

test("an empty library asks where the sounds come from", async () => {
  imports = [];
  render(<App />);
  expect(screen.getByText("Opening your library…")).toBeTruthy();
  expect(await screen.findByText("Where should your sounds come from?")).toBeTruthy();

  const path = screen.getByLabelText("Folder to import");
  fireEvent.change(path, { target: { value: "D:\\Nowhere" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Choose a folder that exists.");

  fireEvent.change(path, { target: { value: "D:\\New" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(await screen.findByText("new kick.wav")).toBeTruthy();
});

test("a folder dropped on the window is imported", async () => {
  vi.stubGlobal("isTauri", true);
  render(<App />);
  await screen.findByText("kick a.wav");

  act(() => {
    dropOnWindow({ payload: { type: "enter", paths: ["D:\\New"] } });
  });
  expect(screen.getByText("Drop the folder to add its sounds")).toBeTruthy();
  act(() => {
    dropOnWindow({ payload: { type: "drop", paths: ["D:\\New", "D:\\Other"] } });
  });
  expect(screen.queryByText("Drop the folder to add its sounds")).toBeNull();
  expect((await screen.findByRole("alert")).textContent).toBe("Drop one folder at a time.");

  act(() => {
    dropOnWindow({ payload: { type: "drop", paths: ["D:\\New"] } });
  });
  expect(await screen.findByText("new kick.wav")).toBeTruthy();
});

function speedOfLastSound(): number {
  return lastPlayer.playbackRate;
}

test("loops are played at the project's BPM, also at half or double", async () => {
  samples = [
    sample(1, "slow.wav", { sample_type: "loop", bpm: 80 }),
    sample(2, "fast.wav", { sample_type: "loop", bpm: 180 }),
    sample(3, "no tempo.wav", { sample_type: "loop" }),
    sample(4, "kick.wav", { sample_type: "one_shot", bpm: 80 }),
  ];
  render(<App />);
  await screen.findByText("slow.wav");
  fireEvent.change(screen.getByLabelText("Project BPM"), { target: { value: "92" } });

  press("ArrowDown");
  expect(speedOfLastSound()).toBeCloseTo(92 / 80);
  expect(await screen.findByText(/Previewing at 92 BPM/)).toBeTruthy();
  press("ArrowDown");
  expect(speedOfLastSound()).toBeCloseTo(184 / 180);
  press("ArrowDown");
  expect(speedOfLastSound()).toBe(1);
  expect(await screen.findByText(/BPM unknown/)).toBeTruthy();
  press("ArrowDown");
  expect(speedOfLastSound()).toBe(1);
});

test("a loop that is playing follows a change of the project's BPM", async () => {
  samples = [sample(1, "loop.wav", { sample_type: "loop", bpm: 100 })];
  render(<App />);
  await screen.findByText("loop.wav");
  press("ArrowDown");
  expect(speedOfLastSound()).toBe(1);

  fireEvent.change(screen.getByLabelText("Project BPM"), { target: { value: "110" } });
  expect(speedOfLastSound()).toBeCloseTo(1.1);
  // Not a tempo that FL Studio allows.
  fireEvent.change(screen.getByLabelText("Project BPM"), { target: { value: "1100" } });
  expect(speedOfLastSound()).toBe(1);
});

test("tapping sets the project's BPM, and a pause starts again", async () => {
  render(<App />);
  const tap = await screen.findByRole("button", { name: "Tap" });
  const now = vi.spyOn(performance, "now");
  const tapAt = (times: number[]) => {
    for (const time of times) {
      now.mockReturnValue(time);
      fireEvent.click(tap);
    }
  };

  tapAt([1000]);
  expect(screen.getByLabelText<HTMLInputElement>("Project BPM").value).toBe("");
  tapAt([1490, 2010, 2500]);
  expect(screen.getByLabelText<HTMLInputElement>("Project BPM").value).toBe("120");
  tapAt([9000, 9600]);
  expect(screen.getByLabelText<HTMLInputElement>("Project BPM").value).toBe("100");
});

test("the sounds that fit the project can be shown alone, and the project is remembered", async () => {
  const { unmount } = render(<App />);
  await screen.findByText("snare.wav");
  const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "Fits my project" });
  expect(button().disabled).toBe(true);

  fireEvent.change(screen.getByLabelText("Project BPM"), { target: { value: "92" } });
  fireEvent.change(screen.getByLabelText("Project key"), { target: { value: "A minor" } });
  fireEvent.click(button());
  await waitFor(() => {
    expect(requests.at(-1)).toContain("project_bpm=92&project_key=A+minor");
  });

  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  expect(button().getAttribute("aria-pressed")).toBe("false");
  unmount();
  render(<App />);
  expect((await screen.findByLabelText<HTMLInputElement>("Project BPM")).value).toBe("92");
  expect(screen.getByLabelText<HTMLSelectElement>("Project key").value).toBe("A minor");
});

test("a collection can be copied to the FL Studio folder and shown in File Explorer", async () => {
  const invoke = vi.fn<(command: string, args: { path: string }) => Promise<unknown>>((command) => {
    if (command === "hotkey") return Promise.resolve(HOTKEY);
    if (command === "find_update") return Promise.resolve(null);
    return Promise.resolve(command === "plugin:path|join" ? "C:\\Docs\\Klank" : "C:\\Docs");
  });
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  collections = [{ id: 1, name: "Night", count: 4 }];
  render(<App />);
  await screen.findByText("kick a.wav");
  fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  fireEvent.click(await screen.findByRole("button", { name: "Copy to a folder" }));
  const panel = within(screen.getByRole("region", { name: "Copy to a folder" }));
  expect(await panel.findByText("C:\\Docs\\Klank")).toBeTruthy();

  openFolderWindow.mockResolvedValueOnce("D:\\Locked");
  fireEvent.click(panel.getByRole("button", { name: "Use another folder" }));
  await panel.findByText("D:\\Locked");
  fireEvent.click(panel.getByRole("button", { name: "Copy" }));
  expect((await panel.findByRole("alert")).textContent).toBe("The folder could not be made.");

  openFolderWindow.mockResolvedValueOnce("D:\\For FL");
  fireEvent.click(panel.getByRole("button", { name: "Use another folder" }));
  await panel.findByText("D:\\For FL");
  fireEvent.click(panel.getByRole("button", { name: "Copy" }));
  expect((await panel.findByRole("status")).textContent).toBe(
    "1 sound copied, 2 already there, 1 could not be copied.",
  );
  expect(panel.getByText("gone.wav: The sound's file could not be found.")).toBeTruthy();

  fireEvent.click(panel.getByRole("button", { name: "Open folder" }));
  expect(invoke.mock.lastCall?.slice(0, 2)).toEqual(["show_folder", { path: "D:\\For FL" }]);
});

test("credits are saved in a chosen folder, and older ones are replaced only after asking", async () => {
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn() });
  collections = [{ id: 1, name: "Night", count: 4 }];
  render(<App />);
  await screen.findByText("kick a.wav");
  fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  fireEvent.click(await screen.findByRole("button", { name: "Save credits" }));
  const panel = within(screen.getByRole("region", { name: "Save credits" }));
  const choose = (folder: string | null) => {
    openFolderWindow.mockResolvedValueOnce(folder);
    fireEvent.click(panel.getByRole("button", { name: "Choose a folder" }));
  };

  choose("D:\\Open in Excel");
  expect((await panel.findByRole("alert")).textContent).toBe("The credits could not be saved.");

  choose("D:\\Song");
  fireEvent.click(await panel.findByRole("button", { name: "Replace them" }));

  const status = (await panel.findByRole("status")).textContent;
  expect(status).toContain("D:\\Song\\Night credits.xlsx");
  expect(status).toContain("2 sounds have an unknown or limited license.");
  expect(panel.queryByRole("alert")).toBeNull();
});

test("recently used sounds have their own list, and can be collected from it", async () => {
  collections = [{ id: 1, name: "Night", count: 0 }];
  render(<App />);
  await screen.findByText("snare.wav");

  fireEvent.click(screen.getByRole("button", { name: "Recently used" }));
  expect(await screen.findByText(/^Nothing used yet/)).toBeTruthy();

  used = [3];
  fireEvent.click(screen.getByRole("button", { name: "All sounds" }));
  await screen.findByText("kick a.wav");
  fireEvent.click(screen.getByRole("button", { name: "Recently used" }));
  await screen.findByText("1 sound");
  press("ArrowDown");
  expect(selectedName()).toBe("snare.wav");

  fireEvent.click(screen.getByRole("button", { name: "Collect" }));
  fireEvent.click(await screen.findByLabelText("Night"));
  await waitFor(() => {
    expect(collected).toEqual([3]);
  });
});

test("the hotkey can be changed, and an unusable one is refused", async () => {
  let keys = "Ctrl+Shift+Space";
  let works = false;
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: (command: string, args: { keys: string }) => {
      if (command === "hotkey") return Promise.resolve([keys, works]);
      if (command !== "set_hotkey") return Promise.resolve(null);
      // Tauri rejects with the command's text, not with an error object.
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      if (args.keys === "Ctrl+Alt+Delete") return Promise.reject("Not these.");
      keys = args.keys;
      works = true;
      return Promise.resolve();
    },
  });
  render(<App />);
  expect(await screen.findByText(/^Another program uses Ctrl\+Shift\+Space/)).toBeTruthy();
  openSettings();
  const button = await screen.findByRole("button", { name: "Hotkey Ctrl+Shift+Space, change" });
  expect(screen.getByText(/^Another program uses these keys/)).toBeTruthy();

  fireEvent.click(button);
  const held = { ctrlKey: true, altKey: true };
  fireEvent.keyDown(button, { key: "Alt", code: "AltLeft", ...held });
  fireEvent.keyDown(button, { key: "s", code: "KeyS", ctrlKey: true });
  expect(keys).toBe("Ctrl+Shift+Space");
  fireEvent.keyDown(button, { key: "l", code: "KeyL", ...held });
  expect(await screen.findByRole("button", { name: "Hotkey Ctrl+Alt+L, change" })).toBeTruthy();
  expect(screen.queryByText(/^Another program uses/)).toBeNull();
  // The button in the sidebar shows them too.
  expect(screen.getByRole("button", { name: "Small window Ctrl+Alt+L" })).toBeTruthy();

  fireEvent.click(button);
  fireEvent.keyDown(button, { key: "Delete", code: "Delete", ...held });
  expect((await screen.findByRole("alert")).textContent).toBe("Not these.");
  expect(screen.getAllByText("Ctrl+Alt+L")).toHaveLength(2);

  // Esc only gives up on choosing keys, and the settings stay open.
  fireEvent.click(button);
  press("Escape", button);
  expect(screen.getAllByText("Ctrl+Alt+L")).toHaveLength(2);
});

test("the arrow keys play nothing while the settings are open, and picking a kind closes them", async () => {
  render(<App />);
  await screen.findByText("kick a.wav");
  openSettings();
  press("ArrowDown");
  expect(played).toEqual([]);

  const everyKind = screen.getByRole("button", { name: /^Every kind/ });
  expect(everyKind.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(everyKind);
  expect(await screen.findByText("kick a.wav")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Settings" })).toBeNull();
});

describe("after the settings or the kit maker, the list", () => {
  beforeEach(() => {
    samples = Array.from({ length: 300 }, (_, index) =>
      sample(index + 1, `${String(index + 1)}.wav`, { category: "Drums" }),
    );
  });
  const list = () => screen.getByLabelText("Sounds");
  const scrollAndSelect = async () => {
    await screen.findByText("1.wav");
    list().scrollTop = 42 * 200;
    fireEvent.scroll(list());
    fireEvent.mouseDown(await screen.findByText("202.wav"));
  };
  const visit = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
    expect(screen.queryByLabelText("Sounds")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name }));
  };

  test.each(["Settings", "Kit maker"])("is where it was: %s", async (name) => {
    render(<App />);
    await scrollAndSelect();
    const plays = played.length;

    visit(name);

    await waitFor(() => {
      expect(list().scrollTop).toBe(42 * 200);
    });
    // As a browser would.
    fireEvent.scroll(list());
    await waitFor(() => {
      expect(selectedName()).toBe("202.wav");
    });
    expect(played).toHaveLength(plays);
    press("ArrowDown");
    expect(selectedName()).toBe("203.wav");
  });

  test("does not select another sound that is in the same place now", async () => {
    render(<App />);
    await scrollAndSelect();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    samples.shift();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    fireEvent.scroll(list());
    await screen.findByText("203.wav");
    expect(selectedName()).toBeUndefined();
  });

  test("starts at the top when another kind is picked there", async () => {
    render(<App />);
    await scrollAndSelect();
    openSettings();
    fireEvent.click(screen.getByRole("button", { name: /^Drums/ }));

    await screen.findByText("1.wav");
    expect(list().scrollTop).toBe(0);
    expect(selectedName()).toBeUndefined();
    // The first list starts at its top too when the user goes back to it.
    fireEvent.click(screen.getByRole("button", { name: /^Every kind/ }));
    await screen.findByText("1.wav");
    expect(list().scrollTop).toBe(0);
  });
});

test("the folder for copied collections is chosen in the settings and used for copies", async () => {
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: () => Promise.resolve(null) });
  flFolder = "D:\\Last used";
  collections = [{ id: 1, name: "Night", count: 4 }];
  render(<App />);
  await screen.findByText("kick a.wav");
  openSettings();
  await screen.findByText("D:\\Last used");
  const change = screen.getByRole("button", { name: "Change the folder for copied collections" });

  openFolderWindow.mockResolvedValueOnce("D:\\Chosen");
  fireEvent.click(change);
  await screen.findByText("D:\\Chosen");
  openFolderWindow.mockResolvedValueOnce(null);
  fireEvent.click(change);

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(await screen.findByRole("button", { name: "Collections" }));
  fireEvent.click(await screen.findByRole("button", { name: "Copy to a folder" }));
  const panel = within(screen.getByRole("region", { name: "Copy to a folder" }));
  expect(await panel.findByText("D:\\Chosen")).toBeTruthy();
});

test("the settings show the version and look for an update", async () => {
  const answers = [
    () => Promise.resolve(null),
    () => Promise.resolve(null),
    // Tauri rejects with the command's text, not with an error object.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    () => Promise.reject("Check your internet connection."),
  ];
  const offer = () => Promise.resolve({ version: "0.3.0", tags_again: false });
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: (command: string) => {
      if (command === "plugin:app|version") return Promise.resolve("0.2.0");
      if (command === "find_update") return (answers.shift() ?? offer)();
      return Promise.resolve(HOTKEY);
    },
  });
  render(<App />);
  await screen.findByText("kick a.wav");
  openSettings();
  expect(await screen.findByText("Version 0.2.0")).toBeTruthy();
  const check = () => {
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
  };

  check();
  expect(await screen.findByText("You have the newest version.")).toBeTruthy();
  check();
  expect(await screen.findByText("Check your internet connection.")).toBeTruthy();
  check();
  expect(await screen.findByText("Version 0.3.0 is out. Install it on the left.")).toBeTruthy();
  expect(await screen.findByRole("button", { name: "Update available" })).toBeTruthy();
});

test("feedback shows what is filled in, and gives the link if the browser does not open", async () => {
  // jsdom has no windows inside the page.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: (command: string) => {
      if (command === "plugin:app|version") return Promise.resolve("0.2.0");
      return Promise.resolve(command === "find_update" ? null : HOTKEY);
    },
  });
  render(<App />);
  await screen.findByText("kick a.wav");
  openSettings();
  fireEvent.click(await screen.findByRole("button", { name: "Send feedback" }));
  const feedback = within(screen.getByRole("dialog", { name: "Send feedback" }));
  expect(await feedback.findByText("Klank 0.2.0, Windows 11")).toBeTruthy();
  expect(requests).not.toContain("/api/feedback/form?version=0.2.0");

  fireEvent.click(feedback.getByRole("button", { name: "Use GitHub instead" }));
  expect(await feedback.findByText("Your browser could not be opened.")).toBeTruthy();
  expect(feedback.getByText("https://git.test/b")).toBeTruthy();

  fireEvent.click(feedback.getByRole("button", { name: "Open the form" }));
  await waitFor(() => {
    expect(requests).toContain("/api/feedback/form?version=0.2.0");
  });
  expect(feedback.queryByRole("alert")).toBeNull();
  expect(feedback.queryByText("https://git.test/b")).toBeNull();
});

test("the settings open the notes of every version, and of an update that is waiting", async () => {
  // jsdom has no windows inside the page.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const warn = vi.spyOn(console, "warn").mockReturnValue();
  const update = { version: "9.0.0", notes: "\n- Louder kicks.\n- Fewer bugs.", tags_again: false };
  let look = () => Promise.resolve(update);
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: (command: string) => {
      if (command === "plugin:app|version") return Promise.resolve("0.1.0");
      return command === "find_update" ? look() : Promise.resolve(HOTKEY);
    },
  });
  render(<App />);
  await screen.findByRole("button", { name: "Update available" });
  expect(screen.queryByText("Louder kicks.")).toBeNull();
  openSettings();
  const button = await screen.findByRole("button", { name: "What changed" });
  look = () => Promise.reject(new Error("offline"));
  fireEvent.click(button);
  const notes = within(screen.getByRole("dialog", { name: "What changed" }));
  const first = within(notes.getByRole("region", { name: "Version 0.1.0" }));
  expect(first.getByText("Update the app with one click.")).toBeTruthy();
  await waitFor(() => {
    expect(warn).toHaveBeenCalledOnce();
  });
  fireEvent.click(notes.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();

  look = () => Promise.resolve(update);
  fireEvent.click(button);
  const waiting = within(await notes.findByRole("region", { name: "Version 9.0.0" }));
  expect(waiting.getAllByRole("listitem").map((line) => line.textContent)).toEqual([
    "Louder kicks.",
    "Fewer bugs.",
  ]);
  fireEvent.keyDown(notes.getByRole("button", { name: "Close" }), { key: "Escape" });
  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
});

test("an update is offered, shows its progress, and can be tried again when it fails", async () => {
  let report: (percent: number) => void = vi.fn();
  let fail: (reason: string) => void = vi.fn();
  const callbacks: ((message: { index: number; message: number }) => void)[] = [];
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    transformCallback: (callback: (typeof callbacks)[number]) => callbacks.push(callback) - 1,
    invoke: (command: string) => {
      if (command === "hotkey") return Promise.resolve(HOTKEY);
      if (command === "find_update") {
        return Promise.resolve({ version: "0.3.0", tags_again: true });
      }
      let index = 0;
      report = (message) => callbacks.at(-1)?.({ index: index++, message });
      return new Promise((_, reject) => {
        fail = reject;
      });
    },
  });
  render(<App />);
  const notice = within(await screen.findByRole("region", { name: "Update" }));
  expect(notice.getByText(/^Version 0.3.0 updates the tags of all your sounds/)).toBeTruthy();

  fireEvent.click(notice.getByRole("button", { name: "Update available" }));
  act(() => {
    report(42);
  });
  const button = notice.getByRole<HTMLButtonElement>("button", { name: "Downloading: 42%" });
  expect(button.disabled).toBe(true);
  act(() => {
    report(100);
  });
  expect(notice.getByRole("button", { name: "Installing…" })).toBeTruthy();

  fail("No internet.");
  expect((await notice.findByRole("alert")).textContent).toBe("No internet.");
  fireEvent.click(notice.getByRole("button", { name: "Update available" }));
  expect(notice.queryByRole("alert")).toBeNull();
});

test("without an update, or without internet, nothing is offered", async () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue();
  vi.stubGlobal("isTauri", true);
  for (const look of [() => Promise.resolve(null), () => Promise.reject(new Error("offline"))]) {
    vi.stubGlobal("__TAURI_INTERNALS__", {
      invoke: (command: string) => (command === "find_update" ? look() : Promise.resolve(HOTKEY)),
    });
    const { unmount } = render(<App />);
    await screen.findByText("kick a.wav");
    expect(screen.queryByRole("region", { name: "Update" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();
  }
  expect(warn).toHaveBeenCalledOnce();
});

describe("dragging loops in the project's BPM and key", () => {
  const invoke = vi.fn<(command: string, args: { item: string[] }) => Promise<void>>();
  const dragged = () =>
    invoke.mock.calls
      .filter(([command]) => command === "plugin:drag|start_drag")
      .map(([, { item }]) => item[0]);

  beforeEach(() => {
    invoke.mockReset().mockResolvedValue();
    vi.stubGlobal("isTauri", true);
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke, transformCallback: () => 1 });
    localStorage.setItem("FL Studio folder", "D:\\Klank");
    localStorage.setItem("project BPM", "110");
    localStorage.setItem("project key", "A minor");
  });

  const loop = { sample_type: "loop", category: "Synth", bpm: 100 } as const;

  test.each([
    ["the same notes in another mode", { ...loop, key: "C major" }, 0],
    ["up", { ...loop, key: "G minor" }, 2],
    ["down, because that is shorter", { ...loop, key: "D minor" }, -5],
    ["an unsure key", { ...loop, key: "G minor", key_unsure: true }, 0],
    ["drums", { ...loop, category: "Drums", key: "G minor" }, 0],
    ["no key", loop, 0],
  ])("the pitch moves the shortest way: %s", async (_, changes, semitones) => {
    samples = [sample(1, "loop.wav", changes)];
    render(<SmallWindow />);
    dragOut(await screen.findByRole("option"));

    await waitFor(() => {
      expect(dragged()).toEqual(["D:\\Klank\\Matched by Klank\\1a\\loop - 110 BPM.wav"]);
    });
    expect(matches).toEqual([{ speed: 1.1, semitones, tempo: 110, folder: "D:\\Klank" }]);
  });

  test.each([
    ["a one-shot", { ...loop, sample_type: "one_shot" }],
    ["a loop without BPM or key", { ...loop, bpm: null }],
    ["a song", { ...loop, duration_ms: 61_000 }],
  ] as const)("the original is dragged for %s", async (_, changes) => {
    samples = [sample(1, "sound.wav", changes)];
    render(<SmallWindow />);
    dragOut(await screen.findByRole("option"));

    expect(dragged()).toEqual(["D:\\Pack\\sound.wav"]);
    press("ArrowDown");
    expect(screen.queryByText("Original")).toBeNull();
  });

  test.each([
    ["half time", "220", { bpm: 120 }, 220, "at 110 BPM (half time)"],
    ["double time", "60", { bpm: 100 }, 60, "at 120 BPM (double time)"],
    ["a loop that fits already", "110", { bpm: 110 }, 110, "at 110 BPM"],
    ["an unsure BPM", "110", { bpm: 100, bpm_unsure: true }, 110, "at 110 BPM"],
  ])("the button says what the project gets: %s", async (_, project, changes, tempo, text) => {
    localStorage.setItem("project BPM", project);
    samples = [sample(1, "loop.wav", { ...loop, ...changes })];
    render(<App />);
    fireEvent.click(await screen.findByText("loop.wav"));
    press("ArrowDown");
    const button = screen.getByText(text);
    fireEvent.dragStart(button);

    await waitFor(() => {
      expect(matches).toMatchObject([{ tempo }]);
    });
  });

  test("without a project BPM, a loop carries its own, and a hint leads to the field", async () => {
    localStorage.setItem("project BPM", "");
    samples = [sample(1, "loop.wav", loop), sample(2, "guitar.wav", { ...loop, bpm: null })];
    const { unmount } = render(<App />);
    dragOut(await screen.findByText("loop.wav"));
    await waitFor(() => {
      expect(matches).toEqual([{ speed: 1, semitones: 0, tempo: 100, folder: "D:\\Klank" }]);
    });
    press("ArrowDown");
    fireEvent.click(screen.getByText("Set your project's BPM to match loops"));
    expect(document.activeElement).toBe(screen.getByLabelText("Project BPM"));
    unmount();

    render(<SmallWindow />);
    const [, guitar] = await screen.findAllByRole("option");
    press("ArrowDown");
    fireEvent.click(screen.getByText("Set your project's BPM"));
    expect(document.activeElement).toBe(screen.getByLabelText("Project BPM"));
    if (guitar) dragOut(guitar);
    expect(dragged().at(-1)).toBe("D:\\Pack\\guitar.wav");
    press("ArrowDown");
    expect(screen.getByText("BPM unknown")).toBeTruthy();
  });

  test.each([
    ["an unsure BPM", { bpm_unsure: true }, 1],
    ["a BPM in its name, but not the word loop", { sample_type: "unknown" }, 1],
    ["a short hit from a folder with a BPM", { sample_type: "unknown", duration_ms: 400 }, 0],
  ] as const)("a sound carries its tempo or not: %s", async (_, changes, copies) => {
    localStorage.setItem("project BPM", "");
    samples = [sample(1, "sound.wav", { ...loop, duration_ms: 4000, ...changes })];
    render(<SmallWindow />);
    dragOut(await screen.findByRole("option"));
    await waitFor(() => {
      expect(dragged()).toHaveLength(1);
    });
    expect(matches).toHaveLength(copies);
  });

  test("a loop without a BPM leads to the field where the user can set it", async () => {
    samples = [sample(1, "loop.wav", { ...loop, bpm: null })];
    render(<App />);
    fireEvent.click(await screen.findByText("loop.wav"));
    press("ArrowDown");
    fireEvent.click(screen.getByText("Set it, so the loop fits your project"));
    expect(await screen.findByLabelText("BPM")).toBeTruthy();
  });

  test("a loop that is let go too early, or cannot be copied, says so and is not dragged", async () => {
    samples = [sample(1, "a.wav", loop), sample(2, "b.wav", loop)];
    render(<SmallWindow />);
    const [first, second] = await screen.findAllByRole("option");
    if (!first || !second) throw new Error("The list is empty");

    dragOut(first);
    fireEvent.mouseUp(window);
    expect(
      await screen.findByText("The copy for your project is ready. Drag it again."),
    ).toBeTruthy();
    dragOut(second);
    expect(await screen.findByText(/The disk is full/)).toBeTruthy();
    expect(dragged()).toEqual([]);
  });

  test("the preview has the project's key too, and skips loops that are passed quickly", async () => {
    samples = [1, 2, 3].map((id) => sample(id, `${String(id)}.wav`, { ...loop, key: "G minor" }));
    render(<SmallWindow />);
    await screen.findAllByRole("option");
    press("ArrowDown");
    press("ArrowDown");
    press("ArrowDown");
    expect(played).toEqual([]);
    await waitFor(() => {
      expect(played).toEqual(["/api/samples/3/audio?semitones=2"]);
    });
    expect(speedOfLastSound()).toBeCloseTo(1.1);

    press("ArrowUp");
    press("Escape");
    await new Promise((done) => setTimeout(done, 120));
    expect(played).toHaveLength(1);
  });

  test("the settings can turn it off", async () => {
    samples = [sample(1, "loop.wav", { ...loop, key: "G minor" })];
    render(<App />);
    fireEvent.click(await screen.findByText("loop.wav"));
    press("ArrowDown");
    expect(screen.getByText("at 110 BPM, +2 semitones")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByLabelText("Match loops to my project when I drag them"));
    press("Escape");
    dragOut(await within(await screen.findByLabelText("Sounds")).findByText("loop.wav"));

    expect(dragged()).toEqual(["D:\\Pack\\loop.wav"]);
  });

  test("an online loop is downloaded first", async () => {
    samples = [sample(1, "loop.wav", { ...loop, filepath: null, is_online: true })];
    render(<SmallWindow />);
    dragOut(await screen.findByRole("option"));
    expect(screen.getByText("Downloading loop.wav…")).toBeTruthy();

    await waitFor(() => {
      expect(dragged()).toEqual(["D:\\Klank\\Matched by Klank\\1a\\loop - 110 BPM.wav"]);
    });
    const order = requests.filter((path) => /original|matched/.test(path));
    expect(order).toEqual(["/api/samples/1/original", "/api/samples/1/matched"]);
  });
});

test("the small window finds, plays and drags sounds", async () => {
  samples = [
    sample(1, "loop.wav", { sample_type: "loop", bpm: 100, key: "A minor", duration_ms: 4800 }),
    sample(2, "kick.wav", { sample_type: "one_shot" }),
  ];
  const invoke = vi.fn<(command: string, args: { item: string[] }) => Promise<void>>();
  invoke.mockResolvedValue();
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke, transformCallback: () => 1 });
  localStorage.setItem("project BPM", "110");
  render(<SmallWindow />);
  await screen.findByText("Unsure · 4.80 s · 100 BPM · Am");
  expect(document.activeElement).toBe(screen.getByLabelText("Search"));

  press("ArrowDown", screen.getByLabelText("Search"));
  expect(speedOfLastSound()).toBeCloseTo(1.1);
  const bar = within(screen.getByRole("contentinfo", { name: "Selected sound" }));
  expect(bar.getByText("At 110 BPM")).toBeTruthy();
  fireEvent.dragStart(bar.getByText("Original"));
  expect(invoke.mock.lastCall?.[0]).toBe("plugin:drag|start_drag");
  expect(invoke.mock.lastCall?.[1].item).toEqual(["D:\\Pack\\loop.wav"]);

  localStorage.setItem("FL Studio folder", "D:\\Klank");
  fireEvent.dragStart(bar.getByText("Drag"));
  await waitFor(() => {
    expect(invoke.mock.lastCall?.[1].item).toEqual([
      "D:\\Klank\\Matched by Klank\\1a\\loop - 110 BPM.wav",
    ]);
  });

  fireEvent.change(screen.getByLabelText("Search"), { target: { value: "kick" } });
  expect(await screen.findByText("1 sound")).toBeTruthy();
});

test("picking a kind in the small window shows only its sounds", async () => {
  samples = [
    sample(1, "kick.wav", { category: "Drums", sub_category: "Kick" }),
    sample(2, "snare.wav", { category: "Drums", sub_category: "Snare" }),
    sample(3, "rhodes.wav", { category: "Keys" }),
  ];
  render(<SmallWindow />);
  await screen.findByText("3 sounds");
  const pick = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
  };

  expect(screen.queryByRole("button", { name: "Kick" })).toBeNull();
  pick("Drums");
  expect(await screen.findByText("2 sounds")).toBeTruthy();
  pick("Kick");
  expect(await screen.findByText("1 sound")).toBeTruthy();
  press("ArrowDown");
  expect(selectedName()).toBe("kick.wav");

  pick("Instruments");
  expect(await screen.findByText("rhodes.wav")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Kick" })).toBeNull();
  pick("Instruments");
  expect(await screen.findByText("3 sounds")).toBeTruthy();
});

test("the small window can show favorites, recently used sounds, one-shots or loops", async () => {
  samples = [
    sample(1, "kick.wav", { sample_type: "one_shot", is_favorite: true }),
    sample(2, "break.wav", { sample_type: "loop", is_favorite: true }),
    sample(3, "snare.wav", { sample_type: "one_shot" }),
  ];
  used = [3];
  render(<SmallWindow />);
  await screen.findByText("3 sounds");
  const pick = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
  };

  pick("Filters");
  pick("Favorites");
  expect(await screen.findByText("2 sounds")).toBeTruthy();
  pick("Loops");
  expect(await screen.findByText("1 sound")).toBeTruthy();
  expect(screen.getByText("break.wav")).toBeTruthy();

  pick("Recent");
  expect(await screen.findByText("No sound matches all of this")).toBeTruthy();
  pick("Loops");
  expect(await screen.findByText("snare.wav")).toBeTruthy();

  pick("All");
  expect(await screen.findByText("3 sounds")).toBeTruthy();
});

test("the small window finds similar sounds, and goes back", async () => {
  render(<SmallWindow />);
  fireEvent.mouseDown(await screen.findByText("kick a.wav"));
  fireEvent.click(screen.getByText("Find similar"));

  expect(await screen.findByText(/^2 sounds, the closest first/)).toBeTruthy();
  expect(screen.getByText("Sounds like").textContent).toBe("Sounds like kick a.wav");

  fireEvent.click(screen.getByText("Back to the list"));
  expect(await screen.findByText("3 sounds")).toBeTruthy();
});

test("the small window's list stays when a sound cannot be compared yet", async () => {
  render(<SmallWindow />);
  fireEvent.mouseDown(await screen.findByText("snare.wav"));
  fireEvent.click(screen.getByText("Find similar"));

  expect(await screen.findByText(/This sound has not been analyzed yet/)).toBeTruthy();
  expect(screen.getByText("kick a.wav")).toBeTruthy();
});

test("the small window looks for new sounds each time it is shown", async () => {
  render(<SmallWindow />);
  await screen.findByText("snare.wav");
  press("ArrowDown");

  samples = [...samples, sample(4, "tom.wav")];
  act(() => {
    windowEvents.get("shown")?.();
  });
  expect(await screen.findByText("tom.wav")).toBeTruthy();
  expect(selectedName()).toBe("kick a.wav");
});

test("the small window stops its sound with Esc and when it is hidden", async () => {
  vi.stubGlobal("isTauri", true);
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause");
  render(<SmallWindow />);
  await screen.findByText("snare.wav");
  press("ArrowDown", screen.getByLabelText("Search"));

  press("Escape", screen.getByLabelText("Search"));
  expect(pause).toHaveBeenCalledTimes(1);
  press(" ");
  windowEvents.get("hidden")?.();
  expect(pause).toHaveBeenCalledTimes(2);
});

test("a wrong kind can be corrected in the small window", async () => {
  samples = [
    sample(1, "a.wav", { category: "Bass", sub_category: "808/Sub", category_unsure: true }),
    sample(2, "b.wav"),
  ];
  render(<SmallWindow />);
  const row = await screen.findByRole("option", { name: /a\.wav/ });
  fireEvent.mouseDown(row);
  const change = screen.getByRole("button", { name: "Kind: 808/Sub. Change it" });
  fireEvent.click(change);
  const menu = within(screen.getByRole("region", { name: "Pick the right kind" }));
  expect(menu.getByRole("button", { pressed: true }).textContent).toBe("808/Sub");
  fireEvent.click(menu.getByText("Kick"));

  expect(await within(row).findByText("Kick")).toBeTruthy();
  expect(corrections).toEqual([{ category: "Drums", sub_category: "Kick" }]);
  expect(screen.queryByRole("region", { name: "Pick the right kind" })).toBeNull();

  fireEvent.mouseDown(screen.getByRole("option", { name: /b\.wav/ }));
  fireEvent.click(screen.getByText("Set kind"));
  fireEvent.click(screen.getByText("Guitar"));
  await waitFor(() => {
    expect(corrections.at(-1)).toEqual({ category: "Guitar", sub_category: null });
  });
});

test("the menu of kinds in the small window closes without saving", async () => {
  render(<SmallWindow />);
  fireEvent.mouseDown(await screen.findByText("kick a.wav"));
  const menu = () => screen.queryByRole("region", { name: "Pick the right kind" });
  fireEvent.click(screen.getByRole("button", { name: /Change it/ }));
  expect(menu()).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(menu()).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /Change it/ }));
  fireEvent.mouseDown(screen.getByText("snare.wav"));
  expect(menu()).toBeNull();
  expect(corrections).toEqual([]);
});

test("the small window shows each sound's kind, and marks an unsure one", async () => {
  samples = [
    sample(1, "kick.wav", { category: "Drums", sub_category: "Kick" }),
    sample(2, "rhodes.wav", { category: "Keys", category_unsure: true }),
    sample(3, "new.wav", { analysis_status: "pending" }),
  ];
  render(<SmallWindow />);
  await screen.findByText("kick.wav");

  const rows = within(screen.getByLabelText("Sounds"))
    .getAllByRole("option")
    .map((row) => within(row));
  expect(rows[0]?.getByText("Kick")).toBeTruthy();
  expect(rows[1]?.getByText("Keys?")).toBeTruthy();
  expect(rows[2]?.getByText("Waiting · 0.50 s")).toBeTruthy();
});

test("the project is shared between the two windows", async () => {
  render(<SmallWindow />);
  await screen.findByText("snare.wav");

  localStorage.setItem("project BPM", "128");
  act(() => {
    window.dispatchEvent(new StorageEvent("storage"));
  });
  expect(screen.getByRole("button", { name: "Remove 128 BPM" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  expect(screen.getByLabelText<HTMLInputElement>("Project BPM").value).toBe("128");
});

test("the small window's folded filters are shown as labels that take them away", async () => {
  samples = [
    sample(1, "kick.wav", { sample_type: "one_shot", is_favorite: true }),
    sample(2, "break.wav", { sample_type: "loop", is_favorite: true }),
    sample(3, "snare.wav", { sample_type: "one_shot" }),
  ];
  localStorage.setItem("project key", "A minor");
  render(<SmallWindow />);
  await screen.findByText("3 sounds");
  const click = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
  };
  const labels = () =>
    within(screen.getByRole("group", { name: "Filters in use" }))
      .getAllByRole("button")
      .map((label) => label.getAttribute("aria-label"));
  expect(labels()).toEqual(["Remove A minor"]);

  click("Filters");
  click("Favorites");
  click("Loops");
  click("Fits my project");
  expect(screen.queryByRole("group", { name: "Filters in use" })).toBeNull();
  click("Filters");
  expect(screen.queryByRole("textbox", { name: "Project BPM" })).toBeNull();
  expect(labels()).toEqual([
    "Remove Favorites",
    "Remove Loops",
    "Remove A minor",
    "Remove Fits my project",
  ]);
  expect(await screen.findByText("1 sound")).toBeTruthy();

  click("Remove Loops");
  expect(await screen.findByText("2 sounds")).toBeTruthy();
  click("Remove Favorites");
  expect(await screen.findByText("3 sounds")).toBeTruthy();
  // Without a project, there is nothing that sounds could fit.
  click("Remove A minor");
  expect(screen.queryByRole("group", { name: "Filters in use" })).toBeNull();
});

test("the shared library can be used without a folder", async () => {
  imports = [];
  samples = [];
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Use Klank’s free library" }));
  expect(
    await screen.findByText("Adding Klank’s free library: 2,000 of 80,000 sounds"),
  ).toBeTruthy();

  samples = [sample(1, "online.wav", { filepath: null, is_online: true })];
  shared = { state: "on", done: 0, total: 0, error: null, sounds: 1 };
  await screen.findByText("online.wav");
  expect(screen.queryByText(/Adding Klank/)).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "On my PC" }));
  await waitFor(() => {
    expect(requests.some((path) => path.includes("on_this_computer=true"))).toBe(true);
  });
});

test("the shared library can be turned off, and tried again after a problem", async () => {
  shared = { state: "failed", done: 0, total: 0, error: "Are you online?", sounds: 0 };
  render(<App />);
  await screen.findByText("kick a.wav");
  openSettings();
  const settings = within(screen.getByRole("region", { name: "Klank’s library" }));
  expect(settings.getByRole("alert").textContent).toBe("Are you online?");

  shared = { ...shared, error: null };
  fireEvent.click(settings.getByRole("button", { name: "Try again" }));
  const toggle = await settings.findByRole("switch", { name: "Use Klank’s free library" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await waitFor(() => {
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });
});

test("the previews next to the selected sound are loaded ahead", async () => {
  samples = [1, 2, 3, 4].map((id) => sample(id, `${String(id)}.wav`, { is_online: id !== 2 }));
  render(<App />);
  await screen.findByText("4 sounds");
  press("ArrowDown");
  press("ArrowDown");
  press("ArrowDown");
  await waitFor(() => {
    expect(requests).toContain("/api/samples/4/audio");
  });
  // This one is on the computer already.
  expect(requests).not.toContain("/api/samples/2/audio");
});

test("an online sound is downloaded when it is dragged", async () => {
  const invoke = vi.fn<(command: string, options?: { item: string[] }) => Promise<unknown>>(
    (command) => Promise.resolve(command === "plugin:drag|start_drag" ? undefined : HOTKEY),
  );
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke, transformCallback: () => 1 });
  const drags = () => invoke.mock.calls.filter(([command]) => command.includes("start_drag"));
  samples = [1, 2].map((id) =>
    sample(id, `${String(id)}.wav`, { filepath: null, is_online: true }),
  );
  render(<App />);

  dragOut(await screen.findByText("1.wav"));
  expect(screen.getByText("Downloading 1.wav…")).toBeTruthy();
  await waitFor(() => {
    expect(drags().map(([, options]) => options?.item)).toEqual([["C:\\Music\\Klank\\online.wav"]]);
  });

  // Windows would drop it wherever the mouse is, once the button is up.
  dragOut(screen.getByText("2.wav"));
  fireEvent.mouseUp(document.body);
  await screen.findByText("2.wav is ready. Drag it again.");
  expect(drags()).toHaveLength(1);
  dragOut(screen.getByText("2.wav"));
  await waitFor(() => {
    expect(drags()).toHaveLength(2);
  });
});

test.each([
  ["window", App],
  ["small window", SmallWindow],
])("the %s marks online sounds, and hides their numbers", async (_, Window) => {
  samples = [
    sample(1, "mine [2].wav"),
    sample(2, "rain [263509].wav", { filepath: null, is_online: true }),
  ];
  render(<Window />);

  const online = (await screen.findByText("rain.wav")).closest<HTMLElement>("[role=option]");
  const mine = screen.getByText("mine [2].wav").closest<HTMLElement>("[role=option]");
  if (!online || !mine) throw new Error("The rows are missing.");
  expect(within(online).getByRole("img", { name: "Online" })).toBeTruthy();
  expect(within(online).getByTitle("rain [263509].wav")).toBeTruthy();
  expect(within(mine).queryByRole("img", { name: "Online" })).toBeNull();
});

test("selected online sounds are downloaded and dragged together", async () => {
  const items: string[][] = [];
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: (command: string, options: { item: string[] }) => {
      if (command !== "plugin:drag|start_drag") return Promise.resolve(HOTKEY);
      items.push(options.item);
      return Promise.resolve();
    },
    transformCallback: () => 1,
  });
  samples = [
    sample(1, "mine.wav"),
    sample(2, "rain.wav", { filepath: null, is_online: true }),
    sample(3, "wind.wav", { filepath: null, is_online: true }),
  ];
  render(<App />);
  await screen.findByText("mine.wav");
  fireEvent.keyDown(document.body, { key: "a", ctrlKey: true });

  fireEvent.dragStart(await screen.findByText("Drag 3 sounds"));
  expect(screen.getByText("Downloading 2 sounds…")).toBeTruthy();
  const online = "C:\\Music\\Klank\\online.wav";
  await waitFor(() => {
    expect(items).toEqual([["D:\\Pack\\mine.wav", online, online]]);
  });

  // They are on this computer now, so nothing has to be downloaded again.
  fireEvent.dragStart(screen.getByText("Drag 3 sounds"));
  expect(items).toHaveLength(2);
});

test("the tagger is only downloaded when the user wants it", async () => {
  analysis = { ...analysis, state: "needs_download", has_tagger: false, waiting: 1200 };
  const view = render(<App />);
  const bar = within(await screen.findByRole("region", { name: "Tagging" }));
  expect(bar.getByText(/^1,200 sounds are only sorted by their names\..*739 MB/)).toBeTruthy();
  fireEvent.click(bar.getByRole("button", { name: "Not now" }));
  expect(screen.queryByRole("region", { name: "Tagging" })).toBeNull();
  view.unmount();

  render(<App />);
  await screen.findByText("kick a.wav");
  expect(screen.queryByRole("region", { name: "Tagging" })).toBeNull();
  openSettings();
  fireEvent.click(await screen.findByRole("button", { name: "Download 739 MB" }));
  await waitFor(() => {
    expect(requests).toContain("/api/analysis/resume");
  });
});

test("the shared library says who made its sounds, and they can be reported", async () => {
  shared = { state: "on", done: 0, total: 0, error: null, sounds: 2 };
  samples = [sample(1, "mine.wav"), sample(2, "online.wav", { is_online: true })];
  render(<App />);
  fireEvent.mouseDown(await screen.findByText("mine.wav"));
  const player = within(await screen.findByLabelText("Selected sound"));
  expect(player.queryByRole("button", { name: "Report" })).toBeNull();
  fireEvent.mouseDown(screen.getByText("online.wav"));
  fireEvent.click(await screen.findByRole("button", { name: "Report" }));
  await waitFor(() => {
    expect(requests).toContain("/api/samples/2/report");
  });

  openSettings();
  fireEvent.click(await screen.findByRole("button", { name: "Who made them" }));
  const makers = within(screen.getByRole("dialog", { name: "Who made these sounds" }));
  expect((await makers.findByText("Ann")).parentElement?.textContent).toBe("Ann1,200 · CC-BY-4.0");
  expect(makers.getByText("Unknown").parentElement?.textContent).toBe("Unknown1 · License unknown");
});

describe("the order of the list", () => {
  const orders = () =>
    requests
      .filter((request) => request.startsWith("/api/samples?"))
      .map((request) => new URLSearchParams(request.split("?")[1]).get("sort"));

  test("is chosen in the sentence, and stays when the filters are cleared", async () => {
    render(<App />);
    await screen.findByText("snare.wav");
    const counted = () => requests.filter((request) => request.includes("counts")).length;
    const before = counted();

    fireEvent.change(screen.getByLabelText("Sort"), { target: { value: "newest" } });
    await screen.findByText("snare.wav");
    expect(orders().at(-1)).toBe("newest");
    expect(counted()).toBe(before);

    fireEvent.change(screen.getByLabelText("One-shots or loops"), { target: { value: "loop" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await screen.findByText("snare.wav");
    expect(orders().at(-1)).toBe("newest");
  });

  test("changes each time the sounds are shuffled", async () => {
    vi.spyOn(Math, "random").mockReturnValueOnce(0.25).mockReturnValueOnce(0.5);
    render(<App />);
    await screen.findByText("snare.wav");

    fireEvent.change(screen.getByLabelText("Sort"), { target: { value: "random" } });
    await screen.findByText("snare.wav");
    fireEvent.click(screen.getByRole("button", { name: "Shuffle again" }));
    await screen.findByText("snare.wav");

    const seeds = requests.flatMap((request) => /sort=random&seed=(\d+)/.exec(request)?.[1] ?? []);
    expect(seeds).toEqual([String(2 ** 29), String(2 ** 30)]);
  });

  test("cannot be chosen while the closest sounds come first", async () => {
    render(<App />);
    await screen.findByText("snare.wav");
    fireEvent.change(screen.getByLabelText("Sort"), { target: { value: "bpm" } });
    await screen.findByText("snare.wav");
    press("ArrowDown");

    fireEvent.click(screen.getByRole("button", { name: "Find similar" }));
    await screen.findByText(/the closest first/);

    expect(screen.queryByLabelText("Sort")).toBeNull();
    expect(requests.some((request) => /similar\?.*sort=/.test(request))).toBe(false);
  });

  test("is folded away in the small window, with a label", async () => {
    render(<SmallWindow />);
    await screen.findByText("snare.wav");
    expect(screen.queryByRole("combobox", { name: "Sort" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.change(screen.getByLabelText("Sort"), { target: { value: "newest" } });
    await waitFor(() => {
      expect(document.querySelector("[data-loading]")).toBeNull();
    });
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Newest first" }));
    await screen.findByText("snare.wav");

    expect(orders()).toEqual([null, "newest", null]);
  });
});

describe("folders", () => {
  beforeEach(() => {
    samples = [
      sample(1, "sub.wav", { filepath: "D:\\Pack\\Bass\\sub.wav" }),
      sample(2, "boom.wav", { filepath: "D:\\Pack\\Drums\\Kicks\\boom.wav" }),
      sample(3, "crack.wav", { filepath: "D:\\Pack\\Drums\\Snares\\crack.wav" }),
    ];
  });
  const click = async (name: string) => {
    fireEvent.click(await screen.findByRole("button", { name }));
  };

  test("show only the sounds in them, step by step", async () => {
    render(<App />);
    await screen.findByText("3 sounds");

    await click("Folders");
    await click("Drums 2");
    expect(await screen.findByText("2 sounds")).toBeTruthy();
    // The numbers beside the kinds follow the folder.
    expect(requests).toContain("/api/samples/counts?folder=D%3A%5CPack%5CDrums");
    await click("Kicks 2");
    expect(await screen.findByText("1 sound")).toBeTruthy();
    expect(screen.getByText("boom.wav")).toBeTruthy();

    await click("All folders");
    expect(await screen.findByText("3 sounds")).toBeTruthy();
  });

  test("leave out sounds that are only online", async () => {
    samples.push(sample(4, "rain.wav", { filepath: null, is_online: true }));
    render(<App />);
    await screen.findByText("4 sounds");

    await click("Folders");

    expect(await screen.findByText("3 sounds")).toBeTruthy();
    expect(screen.queryByText("rain.wav")).toBeNull();
    expect(requests).toContain("/api/samples/counts?on_this_computer=true");
  });

  test("say how to add one when there are none", async () => {
    imports = [];
    packs = [];
    shared = { state: "on", done: 0, total: 0, error: null, sounds: 1 };
    samples = [sample(4, "rain.wav", { filepath: null, is_online: true })];
    render(<App />);
    await click("Folders");

    expect(
      await screen.findByText("No folders yet. Add one in Settings to browse it here."),
    ).toBeTruthy();
  });

  test("lead from a sound to the ones beside it", async () => {
    render(<App />);
    await screen.findByText("3 sounds");
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "crack" } });
    await screen.findByText("1 sound");
    press("ArrowDown");

    await click("Show the folder Snares");

    await waitFor(() => {
      expect(requests.at(-1)).toContain("Snares");
    });
    expect(screen.getByLabelText<HTMLInputElement>("Search").value).toBe("");
    expect(screen.getByText("Snares", { selector: "[aria-current]" })).toBeTruthy();
  });

  test("can be found by name when there are many", async () => {
    packs = Array.from({ length: 40 }, (_, index) => `Pack ${String(index)}`);
    render(<App />);
    await click("Folders");

    fireEvent.change(await screen.findByLabelText("Find a folder"), { target: { value: "K 39" } });
    expect(screen.queryByRole("button", { name: "Pack 3 2" })).toBeNull();
    await click("Pack 39 2");

    expect(await screen.findByText("This folder has no sounds.")).toBeTruthy();
  });
});

describe("removing a folder", () => {
  const ask = async () => {
    render(<App />);
    await screen.findByText("snare.wav");
    openSettings();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    return within(await screen.findByRole("group", { name: "Remove Pack" }));
  };
  const wasRemoved = () => imports.length === 0;

  test("says what happens and asks first", async () => {
    const question = await ask();
    expect(question.getByText(/1,200 sounds leave your library/).textContent).toContain(
      "Your files stay where they are",
    );
    expect(question.getByText(/remembers your own tags/).textContent).toContain("12 of them");

    fireEvent.click(question.getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("group", { name: "Remove Pack" })).toBeNull();
    expect(wasRemoved()).toBe(false);
  });

  test("takes it out of the library", async () => {
    const question = await ask();

    fireEvent.click(question.getByRole("button", { name: "Remove the folder" }));

    expect(await screen.findByText("Where should your sounds come from?")).toBeTruthy();
    expect(wasRemoved()).toBe(true);
  });

  test("says why when it is refused", async () => {
    removal = { sounds: 9, remembered: 0 };
    const question = await ask();
    expect(question.queryByText(/remembers/)).toBeNull();

    fireEvent.click(question.getByRole("button", { name: "Remove the folder" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Wait until the import has ended.");
  });
});

describe("several sounds", () => {
  beforeEach(() => {
    samples = ["a.wav", "b.wav", "c.wav", "d.wav"].map((name, index) => sample(index + 1, name));
  });
  const names = () =>
    within(screen.getByLabelText("Sounds"))
      .queryAllByRole("option", { selected: true })
      .map((row) => row.querySelector("[title]")?.textContent);
  const click = (name: string, keys: { ctrlKey?: boolean; shiftKey?: boolean } = {}) => {
    const row = within(screen.getByLabelText("Sounds")).getByText(name);
    fireEvent.mouseDown(row, keys);
    fireEvent.click(row, keys);
  };
  const bar = () => screen.queryByRole("contentinfo", { name: "Selected sounds" });

  test("are picked with Ctrl and Shift, without playing them", async () => {
    render(<App />);
    await screen.findByText("a.wav");

    click("b.wav");
    click("d.wav", { ctrlKey: true });
    expect(names()).toEqual(["b.wav", "d.wav"]);
    expect(bar()?.textContent).toContain("2 sounds selected");
    click("b.wav", { ctrlKey: true });
    expect(names()).toEqual(["d.wav"]);
    click("a.wav", { shiftKey: true });
    expect(names()).toEqual(["a.wav", "b.wav"]);
    expect(played).toEqual(["/api/samples/2/audio"]);

    click("c.wav");
    expect(names()).toEqual(["c.wav"]);
    expect(bar()).toBeNull();
    expect(played.at(-1)).toBe("/api/samples/3/audio");
  });

  test("are picked from the first to the last with Shift, back and forth", async () => {
    render(<App />);
    await screen.findByText("a.wav");

    click("b.wav");
    click("d.wav", { shiftKey: true });
    expect(names()).toEqual(["b.wav", "c.wav", "d.wav"]);
    click("a.wav", { shiftKey: true });
    expect(names()).toEqual(["a.wav", "b.wav"]);
  });

  test("are picked with the keyboard", async () => {
    render(<App />);
    await screen.findByText("a.wav");
    press("ArrowDown");

    fireEvent.keyDown(document.body, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(document.body, { key: "ArrowDown", shiftKey: true });
    expect(names()).toEqual(["a.wav", "b.wav", "c.wav"]);
    expect(played).toHaveLength(3);
    fireEvent.keyDown(document.body, { key: "ArrowUp", shiftKey: true });
    expect(names()).toEqual(["a.wav", "b.wav"]);
    fireEvent.keyDown(document.body, { key: "a", ctrlKey: true });
    expect(names()).toHaveLength(4);

    press("Escape");
    expect(bar()).toBeNull();
    fireEvent.keyDown(screen.getByLabelText("Search"), { key: "a", ctrlKey: true });
    expect(bar()).toBeNull();
  });

  test("say that loops keep their tempo only when they do not fit the project", async () => {
    samples = [
      sample(1, "a.wav", { sample_type: "loop", bpm: 120 }),
      sample(2, "b.wav", { sample_type: "loop", bpm: 90 }),
      sample(3, "c.wav"),
    ];
    localStorage.setItem("project BPM", "120");
    render(<App />);
    await screen.findByText("a.wav");

    click("a.wav");
    click("c.wav", { ctrlKey: true });
    expect(bar()?.textContent).not.toContain("keep their own BPM");
    click("b.wav", { ctrlKey: true });
    expect(bar()?.textContent).toContain("Loops dragged together keep their own BPM and key");
  });

  test("have a limit, and are loaded when they are out of view", async () => {
    samples = Array.from({ length: 450 }, (_, index) => sample(index + 1, `${String(index)}.wav`));
    const { unmount } = render(<App />);
    await screen.findByText("0.wav");
    fireEvent.keyDown(document.body, { key: "a", ctrlKey: true });
    expect(await screen.findByText("450 sounds selected")).toBeTruthy();
    unmount();

    samples = Array.from({ length: 501 }, (_, index) => sample(index + 1, `${String(index)}.wav`));
    render(<App />);
    await screen.findByText("0.wav");
    fireEvent.keyDown(document.body, { key: "a", ctrlKey: true });
    expect(screen.getByText("You can select up to 500 sounds at once.")).toBeTruthy();
    expect(bar()).toBeNull();
  });

  test.each([
    ["full", App],
    ["small", SmallWindow],
  ])("are dragged together from the %s window, without the missing ones", async (_, Window) => {
    samples[2] = sample(3, "c.wav", { is_missing: true });
    vi.stubGlobal("isTauri", true);
    let dropped: (message: object) => void = vi.fn();
    const items: unknown[] = [];
    vi.stubGlobal("__TAURI_INTERNALS__", {
      invoke: (command: string, args: { item: string[] }) => {
        if (command !== "plugin:drag|start_drag") return Promise.resolve(HOTKEY);
        items.push(args.item);
        return Promise.resolve();
      },
      transformCallback: (callback: typeof dropped) => {
        dropped = callback;
        return 1;
      },
    });
    render(<Window />);
    await screen.findByText("a.wav");
    click("a.wav");
    click("d.wav", { shiftKey: true });

    // Pressing the mouse on one of them keeps the others.
    const row = within(screen.getByLabelText("Sounds")).getByText("b.wav");
    fireEvent.mouseDown(row);
    dragOut(row);
    const paths = ["D:\\Pack\\a.wav", "D:\\Pack\\b.wav", "D:\\Pack\\d.wav"];
    expect(items).toEqual([paths]);
    act(() => {
      dropped({ index: 0, message: { result: "Dropped" } });
    });
    expect(requests.at(-1)).toBe("/api/selection/drags");
    expect(names()).toHaveLength(4);

    fireEvent.dragStart(screen.getByText("Drag 3 sounds"));
    expect(items).toEqual([paths, paths]);
  });

  const pressButton = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
  };

  test("become favorites together, and stop being favorites", async () => {
    samples[0] = sample(1, "a.wav", { is_favorite: true });
    render(<App />);
    await screen.findByText("a.wav");
    click("a.wav");
    click("b.wav", { ctrlKey: true });

    pressButton("Favorite");
    await screen.findByRole("button", { name: "Unfavorite" });
    expect(screen.getByLabelText("Favorite b.wav").getAttribute("aria-pressed")).toBe("true");
    pressButton("Unfavorite");
    await screen.findByRole("button", { name: "Favorite" });

    expect(corrections).toEqual([
      { sample_ids: [1, 2], favorite: true },
      { sample_ids: [1, 2], favorite: false },
    ]);
    expect(names()).toEqual(["a.wav", "b.wav"]);
  });

  test("get the same kind and tags, and nothing else changes", async () => {
    render(<App />);
    await screen.findByText("a.wav");
    click("a.wav");
    click("c.wav", { shiftKey: true });
    pressButton("Edit tags");
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save for all" });
    expect(save.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "Drums|Snare" } });
    pressButton("Add tag warm");
    fireEvent.change(screen.getByLabelText("New tag"), { target: { value: "mine " } });
    fireEvent.click(save);

    expect(await within(screen.getByLabelText("Sounds")).findAllByText("Snare")).toHaveLength(3);
    expect(corrections).toEqual([
      {
        sample_ids: [1, 2, 3],
        correction: { category: "Drums", sub_category: "Snare", add_tags: ["warm", "mine"] },
      },
    ]);
    expect(screen.queryByRole("region", { name: "Edit tags" })).toBeNull();
    expect(bar()?.textContent).toContain("3 sounds selected");
  });

  test("say why their tags could not be saved", async () => {
    samples[3] = sample(99, "gone.wav");
    render(<App />);
    await screen.findByText("a.wav");
    click("c.wav");
    click("gone.wav", { ctrlKey: true });
    pressButton("Edit tags");
    pressButton("Add tag warm");
    pressButton("Save for all");

    expect((await screen.findByRole("alert")).textContent).toBe("Some of these sounds are gone.");
    expect(names()).toHaveLength(2);
  });

  test("go into a collection together", async () => {
    collections = [{ id: 1, name: "Night drive", count: 0 }];
    render(<App />);
    await screen.findByText("a.wav");
    click("b.wav");
    click("d.wav", { ctrlKey: true });

    pressButton("Collect");
    pressButton("Night drive");
    await screen.findByRole("button", { name: "Night drive Added" });

    expect(collected).toEqual([2, 4]);
    pressButton("Clear selection");
    expect(screen.queryByText("Add all to a collection")).toBeNull();
  });
});

test("the kit maker opens from the sidebar and keeps its kit", async () => {
  render(<App />);
  await screen.findByText("snare.wav");
  const open = screen.getByRole("button", { name: "Kit maker" });

  fireEvent.click(open);
  await screen.findByText("kick a.wav");
  expect(screen.queryByText("snare.wav")).toBeNull();
  openSettings();
  fireEvent.click(open);
  fireEvent.click(open);
  await screen.findByText("snare.wav");
  fireEvent.click(open);

  expect(screen.getByText("kick a.wav")).toBeTruthy();
  expect(requests.filter((request) => request.startsWith("/api/kits/new"))).toHaveLength(1);
});

test("a kit can be made around a selected kick, also an online one, but not around a loop", async () => {
  const kick = { category: "Drums", sub_category: "Kick" };
  samples = [
    sample(7, "kick online.wav", { ...kick, filepath: null, is_online: true }),
    sample(8, "kick loop.wav", { ...kick, sample_type: "loop" }),
  ];
  render(<App />);
  await screen.findByText("kick loop.wav");

  press("ArrowDown");
  press("ArrowDown");
  expect(screen.queryByRole("button", { name: "Make a kit" })).toBeNull();
  press("ArrowUp");
  fireEvent.click(screen.getByRole("button", { name: "Make a kit" }));

  await screen.findByRole("button", { name: "Kept" });
  expect(requests.filter((request) => request.startsWith("/api/kits/new"))).toEqual([
    "/api/kits/new?keep=7",
  ]);
});

test("a collection opens in the kit maker if its sounds make a kit", async () => {
  samples = [
    sample(1, "clap.wav", { category: "Drums", sub_category: "Clap" }),
    sample(2, "sub.wav", { category: "Bass", filepath: null, is_online: true }),
    sample(3, "snare.wav", { category: "Drums", sub_category: "Snare" }),
  ];
  collected = [1, 2, 3];
  collections = [{ id: 1, name: "Night", count: 3 }];
  render(<App />);
  await screen.findByText("snare.wav");
  fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  await waitFor(() => {
    expect(requests).toContain("/api/samples?collection=1&limit=4&offset=0");
  });
  await screen.findByText("snare.wav");
  // A kit has no room for two snares.
  expect(screen.queryByRole("button", { name: "Open in kit maker" })).toBeNull();
  cleanup();

  collected = [1, 2];
  collections = [{ id: 1, name: "Night", count: 2 }];
  render(<App />);
  await screen.findByText("snare.wav");
  fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  fireEvent.click(await screen.findByRole("button", { name: "Open in kit maker" }));

  expect(within(screen.getByLabelText("Snare")).getByText("clap.wav")).toBeTruthy();
  expect(within(screen.getByLabelText("Bass")).getByText("sub.wav")).toBeTruthy();
  expect(requests.some((request) => request.startsWith("/api/kits/new"))).toBe(false);
});
