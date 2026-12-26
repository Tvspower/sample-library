// Controls the app's window through WebView2's debugging port.
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const KEY_CODES = { ArrowDown: 40, ArrowUp: 38, KeyL: 76 };
const CTRL_AND_ALT = 3;

/** Connects to the full window, or to the small one, even while that is hidden. */
export async function connect({ small = false } = {}) {
  const socket = new WebSocket(await debuggerUrl(small));
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  };

  let lastId = 0;
  const send = async (method, params) => {
    const id = ++lastId;
    const answer = new Promise((resolve) => waiting.set(id, resolve));
    socket.send(JSON.stringify({ id, method, params }));
    const { result, error } = await answer;
    if (error) throw new Error(`${method}: ${error.message}`);
    return result;
  };
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception.description);
    return result.value;
  };

  return {
    evaluate,
    shows: (text) => evaluate(`document.body?.innerText.includes(${JSON.stringify(text)}) ?? false`),
    click: (text) =>
      evaluate(`[...document.querySelectorAll("button")]
        .find((button) => button.innerText === ${JSON.stringify(text)}).click()`),
    press: async (key, { ctrlAlt = false } = {}) => {
      const modifiers = ctrlAlt ? CTRL_AND_ALT : 0;
      const event = { key, code: key, windowsVirtualKeyCode: KEY_CODES[key], modifiers };
      await send("Input.dispatchKeyEvent", { type: "keyDown", ...event });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
    },
    /** Has to be called once before asking whether a sound has played. */
    watchPlayback: () =>
      evaluate(`(() => {
        const { play } = HTMLMediaElement.prototype;
        HTMLMediaElement.prototype.play = function () {
          window.soundWasHeard = false;
          this.ontimeupdate = () => {
            if (this.currentTime > 0) window.soundWasHeard = true;
          };
          return play.call(this);
        };
      })()`),
    /** Whether the newest sound got past its start. Short ones may have ended again. */
    hasPlayed: () => evaluate("window.soundWasHeard === true"),
    /** Types into the field that has the focus. */
    type: (text) => send("Input.insertText", { text }),
    screenshot: async (file) => {
      const { data } = await send("Page.captureScreenshot", {});
      writeFileSync(file, Buffer.from(data, "base64"));
    },
  };
}

async function debuggerUrl(small) {
  for (let attempt = 0; attempt < 240; attempt++) {
    try {
      const pages = await (await fetch("http://127.0.0.1:9222/json")).json();
      // A window that is still opening has no address yet, so it could be either one.
      const page = pages.find(
        ({ url }) => url.includes("tauri.localhost") && url.endsWith("#small") === small,
      );
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // The window is not open yet.
    }
    await sleep(500);
  }
  throw new Error("The app's window did not open");
}
