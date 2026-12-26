import { isTauri } from "@tauri-apps/api/core";
import type { ReactNode } from "react";

interface Props {
  title?: string;
  onDrag: () => void;
  className: string;
  color?: string;
  children: ReactNode;
}

/** Hands a sound to another program. Only the desktop app can do that. */
export function DragButton({ title, onDrag, className, color, children }: Props) {
  if (!isTauri()) return null;
  return (
    <div
      draggable
      title={title}
      onDragStart={(event) => {
        // The browser's own drag cannot carry a real file.
        event.preventDefault();
        onDrag();
      }}
      className={`flex shrink-0 cursor-grab items-center justify-center ${className}`}
      style={{ backgroundColor: color }}
    >
      {children}
    </div>
  );
}
