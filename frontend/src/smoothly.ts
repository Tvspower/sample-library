import { flushSync } from "react-dom";

let newest: ViewTransition | null = null;

/** Changes what is on the screen, and lets that part fade from the old picture to the new one. */
export function smoothly(part: "page" | "sounds", update: () => void) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    update();
    return;
  }
  const root = document.documentElement;
  // index.css names the part, so that everything else stays live.
  root.dataset.changing = part;
  const transition = document.startViewTransition(() => {
    flushSync(update);
  });
  newest = transition;
  // A hidden window changes without the fade.
  transition.ready.catch(() => undefined);
  void transition.finished.then(() => {
    if (newest === transition) delete root.dataset.changing;
  });
}
