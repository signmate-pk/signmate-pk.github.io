import { Gauge, GraduationCap, Hand, House, LogOut, Printer, MessageSquareText, Monitor, Settings as SettingsIcon, Sparkles, Type } from "lucide-react";
import type { ReactNode } from "react";
import { ROUTES, routeHref, type Route } from "../app/router";
import { enterKiosk, exitKiosk } from "../kiosk/session";
import { useSettings } from "../state/settings";
import { useEngineStatus, usePerf } from "../tracking/hooks";
import { EmergencyButton } from "./Emergency";
import { HoldButton } from "./kiosk/HoldButton";
import { Logo } from "./Logo";
import { ThemePicker } from "./ThemePicker";

const ROUTE_ICONS: Record<Route, ReactNode> = {
  home: <House aria-hidden="true" />,
  translate: <Hand aria-hidden="true" />,
  text: <Type aria-hidden="true" />,
  conversation: <MessageSquareText aria-hidden="true" />,
  learn: <Sparkles aria-hidden="true" />,
  train: <GraduationCap aria-hidden="true" />,
  settings: <SettingsIcon aria-hidden="true" />,
  accuracy: <Gauge aria-hidden="true" />,
  poster: <Printer aria-hidden="true" />,
};

/** Compact "is everything working?" indicator: camera + tracker + live FPS. */
function EngineStatusPill() {
  const status = useEngineStatus();
  const perf = usePerf(1000, status.attached);
  let tone: "ok" | "busy" | "warn" | "error" = "busy";
  let text = "Starting…";
  if (status.camera.state === "error") {
    tone = "error";
    text = status.camera.kind === "permission-denied" ? "Camera blocked" : "Camera problem";
  } else if (status.models.state === "error") {
    tone = "error";
    text = "Tracking failed";
  } else if (status.models.state === "ready" && status.camera.state === "live") {
    if (!status.attached) {
      tone = "ok";
      text = `Ready · ${status.models.delegate}`;
    } else {
      const fps = perf?.fps ?? 0;
      tone = fps >= 24 || fps === 0 ? "ok" : "warn";
      text = `${status.models.delegate} · ${fps > 0 ? Math.round(fps) : "–"} fps`;
    }
  } else if (status.models.state === "loading") {
    text = "Loading tracker…";
  }
  return (
    <div className={`status-pill status-pill--${tone}`} role="status" aria-live="polite">
      <span className="status-pill__dot" aria-hidden="true" />
      <span className="status-pill__text">{text}</span>
    </div>
  );
}

export function TopNav({ route }: { route: Route }) {
  const settings = useSettings();
  const kiosk = settings.kioskMode;
  const routes = ROUTES.filter((item) => item.inNav !== false && !(kiosk && item.operatorOnly));
  return (
    <header className="topnav">
      <a className="brand" href={routeHref("home")} aria-label="SignMate home">
        <Logo size={34} />
        <span className="brand__text">
          <span className="brand__name">SignMate</span>
          <span className="brand__tagline">Breaking the silence, one sign at a time.</span>
        </span>
      </a>
      <nav className="topnav__links" aria-label="Main">
        {routes.map((item) => (
          <a
            key={item.id}
            href={routeHref(item.id)}
            className="topnav__link"
            // The Accuracy Test belongs to training.
            aria-current={route === item.id || (route === "accuracy" && item.id === "train") ? "page" : undefined}
            title={item.label}
          >
            {ROUTE_ICONS[item.id]}
            <span>{item.label}</span>
          </a>
        ))}
      </nav>
      <div className="topnav__actions">
        <EmergencyButton />
        {!kiosk && <EngineStatusPill />}
        {kiosk ? (
          <HoldButton label="Exit kiosk mode" onHeld={exitKiosk}>
            <LogOut aria-hidden="true" />
          </HoldButton>
        ) : (
          <button type="button" className="icon-btn" onClick={enterKiosk} aria-label="Start kiosk mode" title="Kiosk mode (full screen, for exhibitions)">
            <Monitor aria-hidden="true" />
          </button>
        )}
        {!kiosk && <ThemePicker />}
      </div>
    </header>
  );
}
