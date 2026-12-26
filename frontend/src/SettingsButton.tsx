interface Props {
  open: boolean;
  onClick: () => void;
}

const TEETH = [0, 45, 90, 135, 180, 225, 270, 315];

export function SettingsButton({ open, onClick }: Props) {
  return (
    <button
      aria-label="Settings"
      title="Settings"
      aria-pressed={open}
      onClick={onClick}
      className={`grid size-13 shrink-0 place-items-center rounded-xl hover:bg-selected hover:text-ink ${open ? "bg-selected text-ink" : "bg-raised text-soft"}`}
    >
      <svg viewBox="0 0 24 24" className="size-6" fill="currentColor" aria-hidden>
        {/* A ring, so that the button shows through the middle. */}
        <circle cx="12" cy="12" r="5.45" fill="none" stroke="currentColor" strokeWidth="4.3" />
        {TEETH.map((angle) => (
          <rect
            key={angle}
            x="9.9"
            y="1.6"
            width="4.2"
            height="5"
            rx="1.3"
            transform={`rotate(${String(angle)} 12 12)`}
          />
        ))}
      </svg>
    </button>
  );
}
