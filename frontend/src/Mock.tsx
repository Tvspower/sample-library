import type { ReactNode } from "react";
export const V = new URLSearchParams(location.search).get("v") ?? "now";
export const EXTRA = new URLSearchParams(location.search).has("extra");
export function Drum({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 96 84" className={className} aria-hidden fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 34v30c0 9 16 16 36 16s36-7 36-16V34z" fill="#f7956b" />
      <path d="M12 40 24 73 36 48 48 80 60 48 72 73 84 40" stroke="#1a1622" strokeWidth="2.6" opacity=".55" />
      <path d="M12 60v5c0 9 16 16 36 16s36-7 36-16v-5c0 9-16 16-36 16s-36-7-36-16z" fill="#e2c257" />
      <ellipse cx="48" cy="34" rx="38" ry="15.5" fill="#e2c257" />
      <ellipse cx="48" cy="32.5" rx="32.5" ry="11.5" fill="#f3eef8" />
      <g strokeWidth="4.4">
        <path d="M46 32 12 7" stroke="#ee8ebc" /><path d="M54 32 86 5" stroke="#74aaf5" />
      </g>
      <circle cx="46" cy="32" r="3.8" fill="#ee8ebc" /><circle cx="54" cy="32" r="3.8" fill="#74aaf5" />
    </svg>
  );
}
export function Pads({ className }: { className: string }) {
  const on: Record<number, string> = { 0: "#f7956b", 2: "#e2c257", 5: "#ee8ebc", 7: "#74aaf5", 8: "#f7956b", 11: "#4fc9d6" };
  return (
    <svg viewBox="0 0 94 70" className={className} aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <rect key={i} x={(i % 4) * 24} y={Math.floor(i / 4) * 24} width="21" height="21" rx="5.5" fill={on[i] ?? "#ffffff1c"} />
      ))}
    </svg>
  );
}
const TEETH = Array.from({ length: 8 }, (_, i) => i * 45);
export function Gear() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
      <mask id="hole"><rect width="24" height="24" fill="#fff" /><circle cx="12" cy="12" r="3.3" fill="#000" /></mask>
      <g fill="currentColor" mask="url(#hole)">
        <circle cx="12" cy="12" r="7.6" />
        {TEETH.map((a) => <rect key={a} x="9.9" y="1.6" width="4.2" height="6" rx="1.3" transform={`rotate(${String(a)} 12 12)`} />)}
      </g>
    </svg>
  );
}
const T = "rounded-xl bg-raised hover:bg-selected";
export const GearButton = ({ className, onClick }: { className: string; onClick: () => void }) => (
  <button aria-label="Settings" title="Settings" onClick={onClick} className={`grid place-items-center text-soft hover:text-ink ${className}`}><Gear /></button>
);
const Small = ({ className }: { className: string }) => (
  <button className={`${T} flex flex-col items-center justify-center ${className}`}>
    <span className="leading-5">Small window</span><span className="text-sm text-soft">Ctrl+Shift+Space</span>
  </button>
);
export function Bottom({ kit, settings }: { kit: () => void; settings: () => void }): ReactNode {
  if (V === "1") return (<>
    <button onClick={kit} className={`${T} relative flex h-22 items-center overflow-hidden pl-4 text-left text-lg font-bold`}>
      Kit maker<Drum className="absolute top-1.5 right-3 h-19" />
    </button>
    <div className="flex gap-2"><Small className="h-13 flex-1" /><GearButton onClick={settings} className={`${T} size-13`} /></div>
  </>);
  if (V === "2") return (
    <div className="flex h-30 gap-2">
      <button onClick={kit} className={`${T} flex w-24 shrink-0 flex-col items-center justify-center gap-1.5 font-bold`}><Drum className="h-17" />Kit maker</button>
      <div className="flex flex-1 flex-col gap-2"><Small className="flex-1 text-sm [&_span]:text-[13px]" /><GearButton onClick={settings} className={`${T} h-11`} /></div>
    </div>);
  return (<>
    <button onClick={kit} className={`${T} flex h-24 items-center justify-between px-4 text-left text-lg font-bold`}>Kit maker<Pads className="h-16" /></button>
    <Small className="h-13" />
  </>);
}
