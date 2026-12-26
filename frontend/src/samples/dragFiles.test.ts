import { afterEach, expect, test, vi } from "vitest";
import type { Sample } from "../api/client";
import { dragFiles, isOwnDrag } from "./dragFiles";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("several sounds are dragged together, in order, and recognized when they come back", async () => {
  const invoke = vi.fn<(command: string, args: { item: string[] }) => Promise<void>>();
  invoke.mockResolvedValue();
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke, transformCallback: () => 1 });
  const fillText = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect: vi.fn(),
    fillText,
  } as unknown as null);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
  const paths = ["D:\\Pack\\snare.wav", "D:\\Other\\kick.wav"];
  const samples = paths.map((filepath) => ({ filepath, category: "Drums" }) as Sample);

  await dragFiles(samples, vi.fn());

  expect(invoke.mock.lastCall?.[1].item).toEqual(paths);
  expect(fillText.mock.lastCall?.[0]).toBe("2 sounds");
  // Windows may list them in another order.
  expect(isOwnDrag(paths.toReversed())).toBe(true);
  expect(isOwnDrag([...paths, "D:\\Other"])).toBe(false);
  expect(isOwnDrag([])).toBe(false);
});
