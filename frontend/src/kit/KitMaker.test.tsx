import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { KitPiece, Sample } from "../api/client";
import { useProject } from "../project/useProject";
import { stubLayout } from "../stubLayout";
import { fakeAudio } from "./fakeAudio";
import { KitMaker } from "./KitMaker";
import type { Slot } from "./slots";
import { useKit } from "./useKit";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ listen: () => Promise.resolve(vi.fn()) }),
}));

const SLOTS: Slot[] = ["Kick", "Snare", "Hi-Hat", "Bass"];
const onClose = vi.fn();
const onSaved = vi.fn();
let requests: URL[];
let empty: Slot[];
let online: Slot[];
/** The addresses of the audio and originals that were asked for. */
let downloads: string[];
let answer: (url: URL) => Response;
let original: (url: URL) => Response;
let audio: ReturnType<typeof fakeAudio>;
let played: string[];

function piece(slot: Slot, id: number): KitPiece {
  const filename = `${slot} ${String(id)}.wav`;
  const is_online = online.includes(slot);
  const filepath = is_online ? null : `D:\\${filename}`;
  const sample = { id, filename, filepath, is_online, duration_ms: 300 } as Sample;
  return { slot, sample: empty.includes(slot) ? null : sample };
}

/** Gives sounds with new ids each time, except for the kept ones. */
function newKit(url: URL): Response {
  const keep = url.searchParams.getAll("keep").map(Number);
  const round = requests.length * 10;
  const pieces = SLOTS.map((slot, index) =>
    piece(slot, keep.find((id) => id % 10 === index) ?? round + index),
  );
  return Response.json({ pieces });
}

beforeEach(() => {
  requests = [];
  empty = [];
  online = [];
  downloads = [];
  played = [];
  answer = newKit;
  original = (url) => {
    const id = Number(url.pathname.split("/")[3]);
    const filename = `${SLOTS[id % 10] ?? ""} ${String(id)}.wav`;
    return Response.json({ id, filename, filepath: `M:\\${filename}`, is_online: false });
  };
  audio = fakeAudio();
  stubLayout();
  localStorage.clear();
  onClose.mockClear();
  onSaved.mockClear();
  vi.stubGlobal("fetch", (path: string) => {
    const url = new URL(path, "http://127.0.0.1");
    if (url.pathname === "/api/kits/new") {
      requests.push(url);
      return Promise.resolve(answer(url));
    }
    if (url.pathname.endsWith("/drags")) {
      played.push(url.pathname);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    downloads.push(url.pathname);
    if (url.pathname.endsWith("/original")) return Promise.resolve(original(url));
    return Promise.resolve(new Response(new Uint8Array(4)));
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    played.push(this.getAttribute("src") ?? "");
    return Promise.resolve();
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Page() {
  const [project, changeProject] = useProject();
  const kit = useKit(project.key);
  return (
    <KitMaker
      kit={kit}
      project={project}
      onProject={changeProject}
      onSaved={onSaved}
      onClose={onClose}
    />
  );
}

function names(): (string | null | undefined)[] {
  return SLOTS.map((slot) => screen.getByLabelText(slot).querySelector("[title*='D:']")).map(
    (name) => name?.textContent,
  );
}

function press(slot: Slot, name: string) {
  fireEvent.click(within(screen.getByLabelText(slot)).getByRole("button", { name }));
}

function sent(name: string): string[] | undefined {
  return requests.at(-1)?.searchParams.getAll(name);
}

test("a new kit keeps the kept pieces, avoids the seen ones, and Back returns", async () => {
  render(<Page />);
  await screen.findByText("Kick 10.wav");

  press("Snare", "Keep");
  fireEvent.change(screen.getByLabelText("Project key"), { target: { value: "A minor" } });
  fireEvent.click(screen.getByRole("button", { name: "New kit" }));
  await screen.findByText("Kick 20.wav");

  expect(names()).toEqual(["Kick 20.wav", "Snare 11.wav", "Hi-Hat 22.wav", "Bass 23.wav"]);
  expect(sent("keep")).toEqual(["11"]);
  expect(sent("skip")).toEqual(["10", "11", "12", "13"]);
  expect(sent("project_key")).toEqual(["A minor"]);

  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(names()).toEqual(["Kick 10.wav", "Snare 11.wav", "Hi-Hat 12.wav", "Bass 13.wav"]);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Back" }).disabled).toBe(true);
});

test("swapping changes one piece and plays it", async () => {
  render(<Page />);
  await screen.findByText("Bass 13.wav");

  press("Bass", "Swap");
  await screen.findByText("Bass 23.wav");

  expect(sent("keep")).toEqual(["10", "11", "12"]);
  expect(names()).toEqual(["Kick 10.wav", "Snare 11.wav", "Hi-Hat 12.wav", "Bass 23.wav"]);
  await waitFor(() => {
    expect(played).toEqual(["/api/samples/23/audio"]);
  });
});

test("Space plays the beat, which goes on with other pieces, and stopping frees it", async () => {
  localStorage.setItem("preview volume", "50");
  render(<Page />);
  await screen.findByText("Kick 10.wav");

  fireEvent.keyDown(document.body, { key: " " });
  await waitFor(() => {
    expect(audio.playing).toBe(1);
  });
  expect(audio.volume).toBe(0.25);

  press("Kick", "Swap");
  await screen.findByText("Kick 20.wav");
  await waitFor(() => {
    expect(audio.starts.length).toBeGreaterThan(30);
  });
  expect([audio.open, audio.playing]).toEqual([1, 1]);
  expect(played).toEqual([]);

  fireEvent.click(screen.getByRole("button", { name: "Stop the kit" }));
  expect(audio.open).toBe(0);
});

test("a row lights up when the beat hits it, unless Windows shows less motion", async () => {
  render(<Page />);
  await screen.findByText("Kick 10.wav");
  const light = (slot: Slot) =>
    Number(
      screen.getByLabelText(slot).querySelector<HTMLElement>("[style*=opacity]")?.style.opacity,
    );
  const play = () => {
    fireEvent.click(screen.getByRole("button", { name: "Play the kit" }));
  };

  play();
  // At 120 BPM, the first snare is hit after half a second.
  await waitFor(() => {
    expect(light("Kick")).toBeCloseTo(0.3);
  });
  expect(light("Snare")).toBe(0);
  audio.time = 0.5;
  await waitFor(() => {
    expect(light("Snare")).toBeCloseTo(0.3);
  });
  expect(light("Kick")).toBeLessThan(0.05);

  fireEvent.click(screen.getByRole("button", { name: "Stop the kit" }));
  expect(light("Snare")).toBe(0);

  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  play();
  await waitFor(() => {
    expect(audio.playing).toBe(1);
  });
  expect(light("Kick")).toBe(0);
});

test("playing one piece stops the beat, and leaving does too", async () => {
  const { unmount } = render(<Page />);
  fireEvent.mouseDown(await screen.findByText("Kick 10.wav"));
  expect(played).toEqual(["/api/samples/10/audio"]);

  fireEvent.click(screen.getByRole("button", { name: "Play the kit" }));
  expect(audio.open).toBe(1);
  fireEvent.mouseDown(screen.getByText("Kick 10.wav"));
  expect(audio.open).toBe(0);

  fireEvent.click(screen.getByRole("button", { name: "Play the kit" }));
  unmount();
  expect(audio.open).toBe(0);
});

test("a sound that starts in the small window stops the beat", async () => {
  render(<Page />);
  await screen.findByText("Kick 10.wav");
  fireEvent.click(screen.getByRole("button", { name: "Play the kit" }));
  expect(audio.open).toBe(1);

  const smallWindow = new BroadcastChannel("a sound starts");
  smallWindow.postMessage(null);
  await waitFor(() => {
    expect(audio.open).toBe(0);
  });
  smallWindow.close();
});

function catchDrags() {
  const drags: string[][] = [];
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: (_: string, { item }: { item: string[] }) => {
      drags.push(item);
      return Promise.resolve();
    },
    transformCallback: () => 1,
  });
  return drags;
}

test("a kit with online sounds is loaded ahead, and downloaded when it is dragged", async () => {
  const drags = catchDrags();
  online = ["Snare", "Bass"];
  empty = ["Hi-Hat"];
  render(<Page />);

  const handle = await screen.findByText("Drag the whole kit");
  await waitFor(() => {
    expect(downloads.filter((path) => path.endsWith("/audio"))).toEqual([
      "/api/samples/11/audio",
      "/api/samples/13/audio",
    ]);
  });
  fireEvent.dragStart(handle);
  await screen.findByText("Downloading your kit…");
  await waitFor(() => {
    expect(drags).toEqual([["D:\\Kick 10.wav", "M:\\Snare 11.wav", "M:\\Bass 13.wav"]]);
  });
  expect(screen.queryByRole("status")).toBeNull();

  // Nothing is left to download, also not for a kit that has the same sounds.
  const before = downloads.filter((path) => path.endsWith("/original")).length;
  fireEvent.dragStart(handle);
  expect(drags).toHaveLength(2);
  expect(downloads.filter((path) => path.endsWith("/original"))).toHaveLength(before);
});

test("a kit that arrives after the button is up has to be dragged again", async () => {
  const drags = catchDrags();
  online = ["Kick"];
  render(<Page />);

  fireEvent.dragStart(await screen.findByText("Drag the whole kit"));
  fireEvent.mouseUp(document.body);
  await screen.findByText("Your kit is ready. Drag it again.");
  expect(drags).toEqual([]);

  // This is about the other kit.
  press("Kick", "Swap");
  await screen.findByText("Kick 20.wav");
  expect(screen.queryByRole("status")).toBeNull();
});

test("nothing is dragged when a part of the kit cannot be downloaded", async () => {
  const drags = catchDrags();
  online = ["Kick", "Bass"];
  const works = original;
  original = (url) =>
    url.pathname.includes("/13/")
      ? Response.json({ detail: "Are you online?" }, { status: 502 })
      : works(url);
  render(<Page />);

  fireEvent.dragStart(await screen.findByText("Drag the whole kit"));
  await screen.findByText("The kit could not be dragged: Are you online?");
  expect(screen.queryByRole("status")).toBeNull();
  expect(drags).toEqual([]);

  original = works;
  fireEvent.dragStart(screen.getByText("Drag the whole kit"));
  await waitFor(() => {
    expect(drags).toHaveLength(1);
  });
  expect(downloads.filter((path) => path.endsWith("/10/original"))).toHaveLength(1);
});

test("the whole kit or one piece is dragged out and remembered", async () => {
  const invoke = vi.fn<(command: string, args: { item: string[] }) => Promise<void>>();
  invoke.mockResolvedValue();
  let sendToChannel: (message: unknown) => void = vi.fn();
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke,
    transformCallback: (callback: typeof sendToChannel) => {
      sendToChannel = callback;
      return 1;
    },
  });
  empty = ["Hi-Hat"];
  render(<Page />);

  fireEvent.dragStart(await screen.findByText("Drag the whole kit"));
  expect(invoke.mock.lastCall?.[1].item).toEqual([
    "D:\\Kick 10.wav",
    "D:\\Snare 11.wav",
    "D:\\Bass 13.wav",
  ]);
  sendToChannel({ index: 0, message: { result: "Dropped" } });
  expect(played).toEqual([10, 11, 13].map((id) => `/api/samples/${String(id)}/drags`));

  fireEvent.dragStart(screen.getByText("Snare 11.wav"));
  expect(invoke.mock.lastCall?.[1].item).toEqual(["D:\\Snare 11.wav"]);

  invoke.mockRejectedValueOnce("no such file");
  fireEvent.dragStart(screen.getByText("Drag the whole kit"));
  await screen.findByText("The kit could not be dragged: no such file");
});

test("a kit is saved as a collection, and a failure leaves no empty one", async () => {
  const saves: string[] = [];
  let works = false;
  const others = fetch;
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    if (!/collect/.test(path)) return others(path, init);
    saves.push(`${init?.method ?? ""} ${path} ${typeof init?.body === "string" ? init.body : ""}`);
    if (path.endsWith("/collect") && !works) {
      return Promise.resolve(Response.json({ detail: "A sound is gone." }, { status: 404 }));
    }
    if (path === "/api/collections") {
      return Promise.resolve(Response.json({ id: 5, name: "Night", count: 0 }));
    }
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  empty = ["Hi-Hat"];
  render(<Page />);
  await screen.findByText("Kick 10.wav");
  const button = screen.getByRole("button", { name: "Save kit" });

  fireEvent.click(button);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(screen.queryByLabelText("Name of the kit")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.click(button);
  fireEvent.change(screen.getByLabelText("Name of the kit"), { target: { value: "Night" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("A sound is gone.");
  expect(saves.at(-1)).toBe("DELETE /api/collections/5 ");
  expect(onSaved).not.toHaveBeenCalled();

  works = true;
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saved as “Night”, under Collections.");
  expect(saves.slice(-2)).toEqual([
    'POST /api/collections {"name":"Night"}',
    'POST /api/selection/collect {"sample_ids":[10,11,13],"collection_id":5}',
  ]);
  expect(onSaved).toHaveBeenCalledOnce();
});

test("a library without tagged sounds, and a refused kit, are explained", async () => {
  empty = SLOTS;
  render(<Page />);
  await screen.findByText(/^Kits are made from sounds that are tagged/);
  expect(screen.getByText("No kicks found in your library.")).toBeTruthy();

  answer = () => Response.json({ detail: "A sound is gone." }, { status: 422 });
  fireEvent.click(screen.getByRole("button", { name: "New kit" }));
  await screen.findByText("The kit could not be made: A sound is gone.");

  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
});

test("a sound that cannot be downloaded says so until another kit is shown", async () => {
  online = ["Kick"];
  render(<Page />);
  const kick = await screen.findByText("Kick 10.wav");
  vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(
    new DOMException("", "NotSupportedError"),
  );

  fireEvent.mouseDown(kick);
  await screen.findByText("This sound could not be downloaded. Are you online?");
  fireEvent.click(screen.getByRole("button", { name: "New kit" }));
  await screen.findByText("Kick 20.wav");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a piece that cannot be read stops the beat with the reason", async () => {
  render(<Page />);
  await screen.findByText("Kick 10.wav");
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(null, { status: 404 })));

  fireEvent.click(screen.getByRole("button", { name: "Play the kit" }));

  await screen.findByText(/^The kit could not be played: .+ could not be read\. /);
  // Closing comes just after the message is drawn.
  await waitFor(() => {
    expect(audio.open).toBe(0);
  });
});
