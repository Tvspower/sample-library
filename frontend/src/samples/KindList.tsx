import { Glide } from "../Glide";
import type { FilterCounts } from "../api/client";
import type { Filters } from "./filters";
import { countKind, type Kind, KINDS, type PickedKind, UNTAGGED } from "./kinds";

interface Props {
  counts: FilterCounts | null;
  /** The numbers already follow this filter, except for the total. */
  type: Filters["type"];
  /** Null picks every kind. Undefined marks nothing as picked. */
  picked: PickedKind | null | undefined;
  onPick: (picked: PickedKind | null) => void;
}

const BUTTON =
  "flex w-full items-center rounded-xl px-3 text-left -outline-offset-2 hover:bg-raised";

/** The kinds of sound in the sidebar. The picked one opens to show its smaller groups. */
export function KindList({ counts, type, picked, onPick }: Props) {
  // Every sound is a one-shot, a loop or unknown, also when it has no kind yet.
  const total = counts?.sample_type
    .filter(({ value }) => !type || value === type)
    .reduce((sum, { count }) => sum + count, 0);

  return (
    <nav aria-label="Kinds of sound" className="min-h-0 flex-1 overflow-y-auto">
      <button
        aria-pressed={picked === null}
        onClick={() => {
          onPick(null);
        }}
        className={`${BUTTON} h-11 font-semibold ${picked === null ? "bg-raised" : ""}`}
      >
        <span className="flex-1">Every kind</span> <Count value={total} />
      </button>
      {[...KINDS, UNTAGGED].map((kind) => {
        const open = picked?.kind === kind;
        return (
          <div key={kind.name}>
            <button
              aria-pressed={open}
              onClick={() => {
                onPick(open && picked.part === null ? null : { kind, part: null });
              }}
              className={`${BUTTON} h-11 gap-2 font-semibold ${open ? "bg-raised" : ""}`}
              style={{ color: open ? kind.color : undefined }}
            >
              <Shape kind={kind} />
              <span className="flex-1 whitespace-nowrap">{kind.name}</span>{" "}
              <Count value={counts && countKind(counts, { kind, part: null })} />
            </button>
            <Glide as="fold">
              {open && kind.parts.length > 0 && (
                <div className="py-1 pl-10">
                  {kind.parts.map((part) => (
                    <button
                      key={part}
                      aria-pressed={picked.part === part}
                      onClick={() => {
                        onPick({ kind, part: picked.part === part ? null : part });
                      }}
                      className={`${BUTTON} h-7 text-sm ${picked.part === part ? "bg-raised" : ""}`}
                      style={{ color: picked.part === part ? kind.color : undefined }}
                    >
                      <span className="flex-1">{part}</span>{" "}
                      <Count value={counts && countKind(counts, { kind, part })} />
                    </button>
                  ))}
                </div>
              )}
            </Glide>
          </div>
        );
      })}
    </nav>
  );
}

function Count({ value }: { value: number | null | undefined }) {
  return (
    <span className="text-sm font-medium text-dim tabular-nums">{value?.toLocaleString("en")}</span>
  );
}

export function Shape({ kind }: { kind: Kind }) {
  return (
    <svg
      viewBox="0 0 63 100"
      preserveAspectRatio="none"
      className="h-6 w-8 shrink-0"
      fill={kind.color}
      aria-hidden
    >
      {kind.shape.map((height, index) => (
        <rect key={index} x={index * 4} y={50 - height / 2} width={2.6} height={height} />
      ))}
    </svg>
  );
}
