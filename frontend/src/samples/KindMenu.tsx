import type { Sample } from "../api/client";
import { KINDS } from "./kinds";

export type KindOfSample = Pick<Sample, "category" | "sub_category">;

interface Props {
  sample: Sample;
  onPick: (kind: KindOfSample) => void;
}

const BUTTON = "h-7 rounded-md px-2 font-semibold";

/** Every kind a sound can have, to correct a wrong one with one click. */
export function KindMenu({ sample, onPick }: Props) {
  const option = (name: string, color: string, kind: KindOfSample, heading = false) => {
    const current = kind.category === sample.category && kind.sub_category === sample.sub_category;
    const look = heading ? "hover:bg-raised" : "bg-raised hover:bg-selected";
    return (
      <button
        key={name}
        aria-pressed={current}
        onClick={() => {
          onPick(kind);
        }}
        className={`${BUTTON} ${current ? "text-window" : look}`}
        style={current ? { backgroundColor: color } : heading ? { color } : undefined}
      >
        {name}
      </button>
    );
  };

  return (
    <section
      aria-label="Pick the right kind"
      className="motion-safe:animate-arrive absolute inset-x-0 bottom-full flex max-h-[calc(100vh-8rem)] flex-col gap-2 overflow-y-auto border-t border-line bg-sidebar px-3.5 py-3 text-xs"
    >
      {KINDS.map(({ name, color, categories, parts }) => {
        // Instruments are not a category of their own, but several.
        const isCategory = categories.includes(name);
        return (
          <div key={name} className="grid grid-cols-[5.75rem_1fr] items-start">
            <div className="-ml-2">
              {isCategory ? (
                option(name, color, { category: name, sub_category: null }, true)
              ) : (
                <span className={`${BUTTON} inline-flex items-center`} style={{ color }}>
                  {name}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {parts.map((part) =>
                option(
                  part,
                  color,
                  isCategory
                    ? { category: name, sub_category: part }
                    : { category: part, sub_category: null },
                ),
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
