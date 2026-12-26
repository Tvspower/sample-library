import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";

const LOOK = {
  /** Makes room for itself, between what is above and below it. */
  fold: { opening: "motion-safe:animate-unfold", closing: "motion-safe:animate-fold" },
  /** Floats above something. */
  rise: { opening: "motion-safe:animate-arrive", closing: "motion-safe:animate-leave" },
};

interface Props {
  as: keyof typeof LOOK;
  /** The gap of the parent, in Tailwind's units. Without this, it would open at once. */
  gap?: number;
  className?: string;
  /** Empty to close it. */
  children: ReactNode;
}

/** Lets its content glide in, and keeps the last one on the screen until it has glided away. */
export function Glide({ as, gap = 0, className = "", children }: Props) {
  const isOpen = Boolean(children);
  const [last, setLast] = useState<ReactNode>(null);
  if (isOpen && last !== children) setLast(children);
  const element = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (isOpen) return;
    let reopened = false;
    // There are none when Windows is set to show less motion.
    const animations = element.current?.getAnimations() ?? [];
    if (animations.length === 0) setLast(null);
    Promise.all(animations.map(({ finished }) => finished))
      .then(() => {
        if (!reopened) setLast(null);
      })
      // Opening it again stops them.
      .catch(() => undefined);
    return () => {
      reopened = true;
    };
  }, [isOpen]);

  const content = isOpen ? children : last;
  if (!content) return null;
  return (
    <div
      ref={element}
      inert={!isOpen}
      className={`shrink-0 empty:hidden ${isOpen ? LOOK[as].opening : LOOK[as].closing} ${className}`}
      style={{ "--gap": `calc(var(--spacing) * ${String(gap)})` } as CSSProperties}
    >
      {content}
    </div>
  );
}
