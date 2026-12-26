import { vi } from "vitest";

/** For tests: jsdom does not know sizes or the settings of Windows. */
export function stubLayout() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  Element.prototype.getAnimations = () => [];
  document.startViewTransition = (change) => {
    if (typeof change === "function") void change();
    const done = Promise.resolve(undefined);
    return { ready: done, finished: done, updateCallbackDone: done } as unknown as ViewTransition;
  };
}
