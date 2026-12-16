import { LoaderCircle } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { ROUTES, routeHref, useRoute } from "./app/router";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { KioskLayer } from "./components/kiosk/KioskLayer";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { TopNav } from "./components/TopNav";
import { enterKiosk, exitKiosk } from "./kiosk/session";
import { metrics } from "./lib/metrics";
import { HomePage } from "./pages/HomePage";
import { TranslatePage } from "./pages/TranslatePage";
import { shortcutAllowed } from "./lib/shortcuts";
import { engineSettingsOf, getSettings, updateSettings, useSettings } from "./state/settings";
import { applyThemeToDocument } from "./state/themes";
import { getEngine } from "./tracking/engine";

const PAGE_LABELS = {
  home: "Home page",
  translate: "Translate screen",
  text: "Text → Sign screen",
  conversation: "Conversation screen",
  learn: "Learn screen",
  train: "Training Studio",
  settings: "Settings screen",
  accuracy: "Accuracy Test",
  poster: "Poster",
} as const;

// Only the Home page and the Translate screen are in the first download; every other screen loads when
// it is first opened (the avatar's Three.js, the studio, settings, the tests), keeping app start fast.
const TextToSignPage = lazy(() => import("./pages/TextToSignPage").then((module) => ({ default: module.TextToSignPage })));
const ConversationPage = lazy(() => import("./pages/ConversationPage").then((module) => ({ default: module.ConversationPage })));
const LearnPage = lazy(() => import("./pages/LearnPage").then((module) => ({ default: module.LearnPage })));
const TrainPage = lazy(() => import("./pages/TrainPage").then((module) => ({ default: module.TrainPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then((module) => ({ default: module.SettingsPage })));
const AccuracyPage = lazy(() => import("./pages/AccuracyPage").then((module) => ({ default: module.AccuracyPage })));
const PosterPage = lazy(() => import("./pages/PosterPage").then((module) => ({ default: module.PosterPage })));

const PAGES = {
  home: HomePage,
  translate: TranslatePage,
  text: TextToSignPage,
  conversation: ConversationPage,
  learn: LearnPage,
  train: TrainPage,
  settings: SettingsPage,
  accuracy: AccuracyPage,
  poster: PosterPage,
} as const;

export function App() {
  const route = useRoute();
  const settings = useSettings();
  const [shortcuts, setShortcuts] = useState(false);
  // Visitors in kiosk mode only reach the visitor screens.
  const blocked = settings.kioskMode && ROUTES.some((item) => item.id === route && item.operatorOnly);
  const Page = PAGES[blocked ? "translate" : route];

  useEffect(() => {
    if (blocked) window.location.hash = routeHref("translate");
  }, [blocked]);

  useEffect(() => metrics.markScreen(), []);

  // Theme, contrast and text size live on <html> so every element (and the scrollbar) follows.
  useEffect(() => {
    const root = document.documentElement;
    applyThemeToDocument(settings.theme);
    root.dataset.contrast = settings.highContrast ? "high" : "normal";
    root.dataset.text = settings.largeText || settings.kioskMode ? "large" : "normal";
  }, [settings.theme, settings.highContrast, settings.largeText, settings.kioskMode]);

  useEffect(() => {
    getEngine().applySettings(engineSettingsOf(settings));
  }, [settings]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Operator shortcut, also while typing.
      if (event.ctrlKey && event.shiftKey && (event.key === "K" || event.key === "k")) {
        event.preventDefault();
        if (getSettings().kioskMode) exitKiosk();
        else enterKiosk();
        return;
      }
      if (!shortcutAllowed(event)) return;
      if (event.key === "p" || event.key === "P") {
        updateSettings({ showPerf: !getSettings().showPerf });
      } else if (event.key === "?") {
        setShortcuts(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="app">
      <TopNav route={route} />
      <main id="main" className="app__main" tabIndex={-1}>
        <ErrorBoundary key={route} label={PAGE_LABELS[route]}>
          <Suspense
            fallback={
              <div className="page-state">
                <LoaderCircle className="spin" aria-hidden="true" /> Loading…
              </div>
            }
          >
            <Page />
          </Suspense>
        </ErrorBoundary>
      </main>
      {settings.kioskMode && <KioskLayer />}
      {shortcuts && <ShortcutsDialog onClose={() => setShortcuts(false)} />}
    </div>
  );
}
