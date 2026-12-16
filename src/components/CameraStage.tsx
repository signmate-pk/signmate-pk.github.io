import {
  CameraOff,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Frame,
  Gauge,
  Hand,
  LoaderCircle,
  Maximize,
  Minimize,
  RefreshCw,
  ScanFace,
  SunDim,
  Waypoints,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { updateSettings, useSettings } from "../state/settings";
import { CAMERA_ERROR_TEXT } from "../tracking/camera";
import { getEngine, type EngineStatus } from "../tracking/engine";
import { useEngineStatus } from "../tracking/hooks";
import { GUIDANCE_TEXT, type GuidanceCode } from "../tracking/quality";
import { PerfPanel } from "./PerfPanel";

const GUIDANCE_ICONS: Record<GuidanceCode, ReactNode> = {
  "no-person": <ScanFace aria-hidden="true" />,
  "low-light": <SunDim aria-hidden="true" />,
  "too-close": <ZoomOut aria-hidden="true" />,
  "too-far": <ZoomIn aria-hidden="true" />,
  "hands-out": <Frame aria-hidden="true" />,
  "show-both-hands": <Hand aria-hidden="true" />,
};

function Spinner() {
  return <LoaderCircle className="spin" aria-hidden="true" />;
}

/** Full-cover screens (camera problems, loading) and small non-blocking chips. */
function StageStatus({ status }: { status: EngineStatus }) {
  const { camera, models } = status;
  if (camera.state === "error") {
    const text = CAMERA_ERROR_TEXT[camera.kind];
    return (
      <div className="stage__screen" role="alert">
        <div className="stage__message">
          <CameraOff className="stage__message-icon" aria-hidden="true" />
          <h2>{text.title}</h2>
          <p>{text.detail}</p>
          {camera.retrying && (
            <p className="stage__retrying">
              <Spinner /> Trying again automatically…
            </p>
          )}
          <button type="button" className="btn btn--primary" onClick={() => getEngine().camera.retryNow()}>
            <RefreshCw aria-hidden="true" /> Try again now
          </button>
        </div>
      </div>
    );
  }
  if (camera.state === "idle" || camera.state === "starting") {
    return (
      <div className="stage__screen" role="status">
        <div className="stage__message">
          <Spinner />
          <h2>Starting camera…</h2>
          <p>If your browser asks, choose “Allow” to use the camera.</p>
        </div>
      </div>
    );
  }
  if (models.state === "error") {
    return (
      <div className="stage__screen" role="alert">
        <div className="stage__message">
          <Hand className="stage__message-icon" aria-hidden="true" />
          <h2>Hand tracking could not start</h2>
          <p>{models.message}</p>
          <button type="button" className="btn btn--primary" onClick={() => getEngine().retryModels()}>
            <RefreshCw aria-hidden="true" /> Try again
          </button>
        </div>
      </div>
    );
  }
  return (
    <>
      {models.state === "loading" && (
        <div className="stage__chip" role="status">
          <Spinner /> Loading hand tracking…
        </div>
      )}
      {camera.muted && (
        <div className="stage__screen stage__screen--soft" role="status">
          <div className="stage__message">
            <CameraOff className="stage__message-icon" aria-hidden="true" />
            <h2>Camera paused</h2>
            <p>The system paused the camera. Check the privacy shutter or camera switch.</p>
          </div>
        </div>
      )}
    </>
  );
}

function GuidanceBanner({ code }: { code: GuidanceCode | null }) {
  return (
    <div className="guidance-region" aria-live="polite">
      {code && (
        <div key={code} className="guidance">
          <span className="guidance__icon">{GUIDANCE_ICONS[code]}</span>
          <span>
            <strong className="guidance__title">{GUIDANCE_TEXT[code].title}</strong>
            <span className="guidance__hint">{GUIDANCE_TEXT[code].hint}</span>
          </span>
        </div>
      )}
    </div>
  );
}

function ToolButton({
  pressed,
  label,
  onClick,
  children,
}: {
  pressed?: boolean;
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className="tool-btn" aria-pressed={pressed} aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

function useFullscreen(target: RefObject<HTMLElement | null>) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const update = () => setActive(document.fullscreenElement === target.current && target.current !== null);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, [target]);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else target.current?.requestFullscreen().catch(() => undefined);
  };
  return [active, toggle] as const;
}

/**
 * The live camera view. Shows the shared engine's camera with the skeleton drawn in the same frame,
 * plus guidance, status screens, an optional performance panel and a small toolbar.
 */
export function CameraStage({
  requireBothHands = false,
  maxHeight,
  children,
}: {
  requireBothHands?: boolean;
  /** CSS length limiting the stage height (defaults to the viewport below the nav). */
  maxHeight?: string;
  /** Extra overlays drawn on top of the camera (countdown, recording indicator, ...). */
  children?: ReactNode;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const status = useEngineStatus();
  const settings = useSettings();
  const [fullscreen, toggleFullscreen] = useFullscreen(frameRef);

  useEffect(() => {
    const slot = slotRef.current;
    const canvas = canvasRef.current;
    if (!slot || !canvas) return;
    return getEngine().attach(slot, canvas);
  }, []);

  useEffect(() => {
    const engine = getEngine();
    engine.setRequireBothHands(requireBothHands);
    return () => engine.setRequireBothHands(false);
  }, [requireBothHands]);

  const ratio = status.camera.state === "live" && status.camera.height > 0 ? status.camera.width / status.camera.height : 16 / 9;

  return (
    <section className="stage" aria-label="Camera">
      <div
        ref={frameRef}
        className={`stage__frame${fullscreen ? " stage__frame--fullscreen" : ""}`}
        style={{ "--ratio": ratio, ...(maxHeight ? { "--stage-max-h": maxHeight } : {}) } as CSSProperties}
      >
        <div ref={slotRef} className="stage__video" />
        <canvas ref={canvasRef} className="stage__canvas" role="img" aria-label="Camera view with hand skeleton" />
        {children}
        <GuidanceBanner code={status.guidance} />
        <StageStatus status={status} />
        {settings.showPerf && <PerfPanel onClose={() => updateSettings({ showPerf: false })} />}
        <div className="stage__toolbar" role="toolbar" aria-label="Camera view options">
          <ToolButton
            label={settings.showSkeleton ? "Hide skeleton" : "Show skeleton"}
            pressed={settings.showSkeleton}
            onClick={() => updateSettings({ showSkeleton: !settings.showSkeleton })}
          >
            <Waypoints aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label={settings.showVideo ? "Privacy view: hide camera image" : "Show camera image"}
            pressed={!settings.showVideo}
            onClick={() => updateSettings({ showVideo: !settings.showVideo })}
          >
            {settings.showVideo ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
          </ToolButton>
          <ToolButton
            label={settings.mirror ? "Mirror view on" : "Mirror view off"}
            pressed={settings.mirror}
            onClick={() => updateSettings({ mirror: !settings.mirror })}
          >
            <FlipHorizontal2 aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Performance panel (P)"
            pressed={settings.showPerf}
            onClick={() => updateSettings({ showPerf: !settings.showPerf })}
          >
            <Gauge aria-hidden="true" />
          </ToolButton>
          <ToolButton label={fullscreen ? "Exit full screen" : "Full screen"} onClick={toggleFullscreen}>
            {fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
          </ToolButton>
        </div>
      </div>
    </section>
  );
}
