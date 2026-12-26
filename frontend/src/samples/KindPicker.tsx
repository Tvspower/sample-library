import { Glide } from "../Glide";
import { Shape } from "./KindList";
import { KINDS, type PickedKind } from "./kinds";

interface Props {
  picked: PickedKind | null;
  onPick: (picked: PickedKind | null) => void;
}

/** The kinds of sound in the small window. The picked one shows its smaller groups below. */
export function KindPicker({ picked, onPick }: Props) {
  return (
    <nav aria-label="Kinds of sound" className="flex flex-col gap-2.5">
      <div className="flex gap-1">
        {KINDS.map((kind) => {
          const open = picked?.kind === kind;
          return (
            <button
              key={kind.name}
              aria-pressed={open}
              onClick={() => {
                onPick(open ? null : { kind, part: null });
              }}
              // Longer names get more of the width.
              className={`flex flex-auto flex-col items-center gap-1 rounded-xl px-0.5 py-1.5 text-xs font-semibold hover:bg-raised ${
                open ? "bg-raised" : "bg-window"
              } ${picked && !open ? "opacity-60" : ""}`}
              style={{ color: open ? kind.color : undefined }}
            >
              <Shape kind={kind} />
              {kind.name}
            </button>
          );
        })}
      </div>
      <Glide as="fold" gap={2.5}>
        {picked && (
          <div className="flex flex-wrap gap-1.5">
            {picked.kind.parts.map((part) => {
              const chosen = picked.part === part;
              return (
                <button
                  key={part}
                  aria-pressed={chosen}
                  onClick={() => {
                    onPick({ kind: picked.kind, part: chosen ? null : part });
                  }}
                  className={`h-7 rounded-full px-2.5 text-sm ${
                    chosen ? "font-semibold text-window" : "bg-raised text-soft hover:bg-selected"
                  }`}
                  style={{ backgroundColor: chosen ? picked.kind.color : undefined }}
                >
                  {part}
                </button>
              );
            })}
          </div>
        )}
      </Glide>
    </nav>
  );
}
