import { UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getSettings } from "../state/settings";
import { useFrameListener, useTrackingSummary } from "../tracking/hooks";
import { HAND_COLORS } from "../tracking/overlay";
import type { AssignmentMethod, HandSide } from "../tracking/types";
import { BodySpaceRenderer } from "./bodySpaceRenderer";
import { ConfidenceBar } from "./ui";

const ASSIGNMENT_TEXT: Record<AssignmentMethod, string> = {
  none: "",
  pose: "Left/right from body pose",
  label: "Left/right from hand shape",
  position: "Left/right from position",
};

function HandRow({ side, present, score }: { side: HandSide; present: boolean; score: number }) {
  const name = side === "left" ? "Left hand" : "Right hand";
  return (
    <div className="track-row">
      <span className="track-row__dot" style={{ background: HAND_COLORS[side] }} aria-hidden="true">
        {side === "left" ? "L" : "R"}
      </span>
      <div className="track-row__body">
        <div className="track-row__line">
          <span className="track-row__name">{name}</span>
          <span className={`track-row__state${present ? " track-row__state--on" : ""}`}>
            {present ? `${Math.round(score * 100)}%` : "Not visible"}
          </span>
        </div>
        <ConfidenceBar value={present ? score : 0} color={HAND_COLORS[side]} label={`${name} confidence`} />
      </div>
    </div>
  );
}

/** Which hands and body parts are tracked right now. */
export function TrackingCard() {
  const summary = useTrackingSummary();
  return (
    <section className="card" aria-labelledby="tracking-title">
      <header className="card__header">
        <h2 id="tracking-title">Live tracking</h2>
        {summary.assignment !== "none" && <span className="badge">{ASSIGNMENT_TEXT[summary.assignment]}</span>}
      </header>
      <HandRow side="left" present={summary.left.present} score={summary.left.score} />
      <HandRow side="right" present={summary.right.present} score={summary.right.score} />
      <div className="track-row">
        <span className="track-row__dot track-row__dot--body" aria-hidden="true">
          <UserRound />
        </span>
        <div className="track-row__body">
          <div className="track-row__line">
            <span className="track-row__name">Face &amp; upper body</span>
            <span className={`track-row__state${summary.body ? " track-row__state--on" : ""}`}>
              {summary.body ? "Tracked" : "Not found"}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

/** "What the model sees": the hands in body coordinates. */
export function BodySpaceCard() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<BodySpaceRenderer | null>(null);
  const [hasBody, setHasBody] = useState(false);
  const hasBodyRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new BodySpaceRenderer(canvas);
    rendererRef.current = renderer;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box) renderer.resize(box.width, box.height);
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      rendererRef.current = null;
    };
  }, []);

  useFrameListener((frame) => {
    const ok = rendererRef.current?.draw(frame, getSettings().mirror) ?? false;
    if (ok !== hasBodyRef.current) {
      hasBodyRef.current = ok;
      setHasBody(ok);
    }
  });

  return (
    <section className="card" aria-labelledby="bodyspace-title">
      <header className="card__header">
        <h2 id="bodyspace-title">What the model sees</h2>
        <span className="badge badge--accent">Body-normalized</span>
      </header>
      <div className="bodyspace">
        <canvas ref={canvasRef} className="bodyspace__canvas" role="img" aria-label="Hands drawn relative to the chest" />
        {!hasBody && <p className="bodyspace__hint">Waiting for your shoulders…</p>}
      </div>
      <p className="card__footnote">
        Chest at the centre, shoulder width = 1. Step closer, back, or sideways: this view stays steady, so the
        same sign gives the same numbers for anyone, anywhere in the frame.
      </p>
    </section>
  );
}
