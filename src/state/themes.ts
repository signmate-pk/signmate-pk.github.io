/**
 * The ten colour themes. Colours live in styles/tokens.css ([data-theme="…"]); this file only lists
 * them for the pickers, and switches theme with a short circular reveal where the browser supports it.
 * "dark" and "light" keep their old ids so saved settings stay valid.
 */

export const THEME_IDS = ["dark", "light", "graphite", "ocean", "aurora", "forest", "ember", "paper", "rose", "arctic"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export interface ThemeInfo {
  id: ThemeId;
  label: string;
  scheme: "dark" | "light";
  /** Picker swatch: background, surface, accent. */
  swatch: [string, string, string];
}

export const THEMES: readonly ThemeInfo[] = [
  { id: "dark", label: "Midnight", scheme: "dark", swatch: ["#0a0e13", "#161e28", "#19e3cf"] },
  { id: "light", label: "Daylight", scheme: "light", swatch: ["#f4f7fa", "#ffffff", "#0f766e"] },
  { id: "graphite", label: "Graphite", scheme: "dark", swatch: ["#0b0b0c", "#1a1a1d", "#f4f4f5"] },
  { id: "ocean", label: "Ocean", scheme: "dark", swatch: ["#06101d", "#102036", "#38bdf8"] },
  { id: "aurora", label: "Aurora", scheme: "dark", swatch: ["#0c0a16", "#1b1730", "#a78bfa"] },
  { id: "forest", label: "Forest", scheme: "dark", swatch: ["#07110d", "#13221b", "#34d399"] },
  { id: "ember", label: "Ember", scheme: "dark", swatch: ["#110b09", "#231814", "#fb923c"] },
  { id: "paper", label: "Paper", scheme: "light", swatch: ["#f6f3ec", "#fffdf8", "#1c1917"] },
  { id: "rose", label: "Rose", scheme: "light", swatch: ["#fbf5f6", "#ffffff", "#be185d"] },
  { id: "arctic", label: "Arctic", scheme: "light", swatch: ["#f2f5fa", "#ffffff", "#2563eb"] },
];

export function themeInfo(id: ThemeId): ThemeInfo {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}

/** Puts the theme on <html> (colours, scheme and the browser's title-bar colour). */
export function applyThemeToDocument(id: ThemeId): void {
  const root = document.documentElement;
  const info = themeInfo(id);
  root.dataset.theme = id;
  root.dataset.scheme = info.scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", info.swatch[0]);
}

type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void) => unknown };

/**
 * Switches theme. With the View Transitions API (Chrome, Edge) the new theme grows in a circle from
 * `origin` (the clicked button); otherwise, or with reduced motion, it switches at once.
 */
export function switchTheme(id: ThemeId, save: (id: ThemeId) => void, origin?: { x: number; y: number }): void {
  const doc = document as ViewTransitionDocument;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const apply = () => {
    applyThemeToDocument(id);
    save(id);
  };
  if (!doc.startViewTransition || reduced || document.documentElement.dataset.theme === id) {
    apply();
    return;
  }
  const root = document.documentElement;
  const x = origin?.x ?? window.innerWidth - 40;
  const y = origin?.y ?? 32;
  root.style.setProperty("--vt-x", `${x}px`);
  root.style.setProperty("--vt-y", `${y}px`);
  root.style.setProperty("--vt-r", `${Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))}px`);
  try {
    doc.startViewTransition(apply);
  } catch {
    apply();
  }
}
