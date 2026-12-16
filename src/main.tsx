import "@fontsource-variable/inter";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
// Urdu (Nastaliq) for the optional subtitles; the font file only downloads when Urdu text is shown.
import "@fontsource/noto-nastaliq-urdu/arabic-400.css";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/train.css";
import "./styles/translate.css";
import "./styles/avatar.css";
import "./styles/modes.css";
import "./styles/accuracy.css";
import "./styles/polish.css";
import "./styles/home.css";
import "./styles/poster.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { installConsoleFilter } from "./lib/consoleFilter";
import { errorMessage, recordDiagnostic } from "./lib/diagnostics";
import { metrics } from "./lib/metrics";
import { engineSettingsOf, getSettings } from "./state/settings";
import { getEngine } from "./tracking/engine";

installConsoleFilter();

window.addEventListener("error", (event) => {
  recordDiagnostic("error", "app", event.message || errorMessage(event.error));
});
window.addEventListener("unhandledrejection", (event) => {
  recordDiagnostic("error", "app", `Unhandled: ${errorMessage(event.reason)}`);
});

// Start loading the trackers immediately, in parallel with the first render (app ready < 3 s).
const engine = getEngine();
engine.applySettings(engineSettingsOf(getSettings()));
engine.preload();
metrics.start();

const container = document.getElementById("root");
if (!container) throw new Error("index.html is missing the #root element");

createRoot(container, {
  // Errors caught by an ErrorBoundary are shown in the UI and logged in Diagnostics, not the console.
  onCaughtError: (error) => recordDiagnostic("error", "ui", errorMessage(error)),
  onRecoverableError: (error) => recordDiagnostic("warn", "ui", errorMessage(error)),
}).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
