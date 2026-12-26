import { COLUMNS } from "./SampleRow";
import { percent, timePosition } from "./timeScale";

const TICK_SECONDS = [0.5, 1, 2, 5, 10, 20];
// In the usual window, there is only room for the others.
const EXTRA_TICKS = [1, 10];

export function ListHeader() {
  return (
    <div
      className={`${COLUMNS} h-8 shrink-0 overflow-hidden border-b border-line text-xs text-dim [scrollbar-gutter:stable]`}
      aria-hidden
    >
      <span>Kind</span>
      <span>Name</span>
      <div className="relative h-4.5 max-[900px]:invisible">
        {TICK_SECONDS.map((seconds) => (
          <span
            key={seconds}
            className={`absolute whitespace-nowrap border-l border-[#8f82a6] pl-1 ${
              EXTRA_TICKS.includes(seconds) ? "max-[1200px]:hidden" : ""
            }`}
            style={{ left: percent(timePosition(seconds * 1000)) }}
          >
            {seconds} s
          </span>
        ))}
      </div>
      <span className="text-right">BPM</span>
      <span>Key</span>
      <span />
    </div>
  );
}
