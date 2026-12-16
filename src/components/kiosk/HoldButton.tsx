import { useRef, useState, type CSSProperties, type ReactNode } from "react";

/**
 * A button that acts only after being held down (for the operator; a quick tap by a visitor does
 * nothing). Shows its progress while held.
 */
export function HoldButton({ holdMs = 2000, onHeld, label, children }: { holdMs?: number; onHeld: () => void; label: string; children: ReactNode }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const start = () => {
    setHolding(true);
    timer.current = window.setTimeout(() => {
      setHolding(false);
      onHeld();
    }, holdMs);
  };
  const cancel = () => {
    window.clearTimeout(timer.current);
    setHolding(false);
  };
  return (
    <button
      type="button"
      className={`icon-btn hold-button${holding ? " hold-button--holding" : ""}`}
      style={{ "--hold": `${holdMs}ms` } as CSSProperties}
      aria-label={`${label} (hold ${Math.round(holdMs / 1000)} seconds)`}
      title={`${label}: hold for ${Math.round(holdMs / 1000)} seconds`}
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onKeyDown={(event) => {
        if ((event.key === "Enter" || event.key === " ") && !event.repeat) start();
      }}
      onKeyUp={cancel}
    >
      {children}
    </button>
  );
}
