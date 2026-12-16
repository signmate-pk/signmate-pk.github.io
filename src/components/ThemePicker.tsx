import { Check, Palette } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { updateSettings, useSettings } from "../state/settings";
import { switchTheme, THEMES, type ThemeId, type ThemeInfo } from "../state/themes";

const save = (theme: ThemeId) => updateSettings({ theme });

function originOf(event: MouseEvent<HTMLElement>): { x: number; y: number } {
  const box = event.currentTarget.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function Swatch({ theme }: { theme: ThemeInfo }) {
  const [bg, surface, accent] = theme.swatch;
  return (
    <span className="theme-swatch" style={{ "--sw-bg": bg, "--sw-surface": surface, "--sw-accent": accent } as CSSProperties} aria-hidden="true">
      <span className="theme-swatch__card" />
      <span className="theme-swatch__dot" />
    </span>
  );
}

/** The grid of ten themes (Settings → Appearance, and inside the nav pop-over). */
export function ThemeGrid({ onPicked, compact = false }: { onPicked?: () => void; compact?: boolean }) {
  const settings = useSettings();
  return (
    <div className={`theme-grid${compact ? " theme-grid--compact" : ""}`} role="radiogroup" aria-label="Colour theme">
      {THEMES.map((theme) => {
        const selected = settings.theme === theme.id;
        return (
          <button
            key={theme.id}
            type="button"
            role="radio"
            aria-checked={selected}
            className="theme-option"
            onClick={(event) => {
              switchTheme(theme.id, save, originOf(event));
              onPicked?.();
            }}
          >
            <Swatch theme={theme} />
            <span className="theme-option__label">{theme.label}</span>
            {selected && <Check className="theme-option__check" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

/** Nav button that opens the theme pop-over. */
export function ThemePicker() {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="theme-picker" ref={wrapRef}>
      <button
        type="button"
        className="icon-btn"
        aria-label="Colour theme"
        title="Colour theme"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <Palette aria-hidden="true" />
      </button>
      {open && (
        <div id={panelId} className="theme-popover" role="dialog" aria-label="Choose a colour theme">
          <p className="theme-popover__title">Theme</p>
          <ThemeGrid compact onPicked={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
