/** Pieces shared by single-word recording and bulk recording. */
import { AlertTriangle, Check, CircleDashed, X } from "lucide-react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { getEngine } from "../../tracking/engine";
import { useTrackingSummary } from "../../tracking/hooks";
import type { GuidanceCode } from "../../tracking/quality";
import { SAMPLE_ISSUE_TEXT } from "../../training/sampleQuality";
import type { RecorderPhase, RecorderResult } from "../../training/useRecorder";
import type { Handedness } from "../../vocabulary/types";

/** Countdown numbers, the REC indicator and the recording progress bar, drawn over the camera. */
export function RecordingOverlay({ phase, count, durationMs }: { phase: RecorderPhase; count: number; durationMs: number }) {
  if (phase === "idle") return null;
  return (
    <div className="rec-overlay" aria-live="assertive">
      {phase === "countdown" && (
        <div key={count} className="rec-overlay__count" aria-label={`Recording in ${count}`}>
          {count}
        </div>
      )}
      {phase === "recording" && (
        <>
          <div className="rec-overlay__badge">
            <span className="rec-overlay__dot" aria-hidden="true" /> Sign now
          </div>
          <div className="rec-overlay__bar" aria-hidden="true">
            <div className="rec-overlay__fill" style={{ "--duration": `${durationMs}ms` } as CSSProperties} />
          </div>
        </>
      )}
      {phase === "saving" && <div className="rec-overlay__badge">Checking…</div>}
    </div>
  );
}

type CheckState = "ok" | "warn" | "bad" | "pending";

function useLiveConditions(intervalMs = 250): { luminance: number | null; issues: readonly GuidanceCode[] } {
  const [state, setState] = useState<{ luminance: number | null; issues: readonly GuidanceCode[] }>({ luminance: null, issues: [] });
  useEffect(() => {
    const engine = getEngine();
    const id = window.setInterval(() => {
      const luminance = engine.getLuminance();
      const issues = engine.getActiveIssues();
      setState((previous) =>
        previous.issues === issues && Math.abs((previous.luminance ?? -1) - (luminance ?? -1)) < 2 ? previous : { luminance, issues },
      );
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return state;
}

const CHECK_ICONS: Record<CheckState, ReactNode> = {
  ok: <Check aria-hidden="true" />,
  warn: <AlertTriangle aria-hidden="true" />,
  bad: <X aria-hidden="true" />,
  pending: <CircleDashed aria-hidden="true" />,
};

/** Live "ready to record?" checks: hands, light, framing, plus movement (checked after recording). */
export function QualityChecklist({ hands }: { hands: Handedness }) {
  const summary = useTrackingSummary();
  const { luminance, issues } = useLiveConditions();
  const visible = (summary.left.present ? 1 : 0) + (summary.right.present ? 1 : 0);
  const handsOk = hands === "two" ? visible === 2 : visible >= 1;
  const light: CheckState = luminance === null ? "pending" : luminance < 50 ? "bad" : luminance < 80 ? "warn" : "ok";
  const framed: CheckState = !summary.body || issues.includes("no-person") ? "bad" : issues.includes("too-close") || issues.includes("too-far") ? "warn" : "ok";
  const inside: CheckState = issues.includes("hands-out") ? "warn" : "ok";
  const checks: [CheckState, string][] = [
    [handsOk ? "ok" : visible > 0 ? "warn" : "bad", hands === "two" ? `Both hands visible (${visible}/2)` : "Signing hand visible"],
    [light, light === "ok" ? "Good lighting" : light === "warn" ? "Lighting is dim" : light === "bad" ? "Too dark" : "Checking light…"],
    [framed, framed === "ok" ? "Head and shoulders in frame" : framed === "warn" ? (issues.includes("too-close") ? "Move back a little" : "Move closer") : "Step into the frame"],
    [inside, inside === "ok" ? "Hands inside the picture" : "Hands touching the edge"],
    ["pending", "Movement is checked after recording"],
  ];
  return (
    <ul className="checklist" aria-label="Recording quality check">
      {checks.map(([state, text]) => (
        <li key={text} className={`checklist__item checklist__item--${state}`}>
          <span className="checklist__icon">{CHECK_ICONS[state]}</span>
          {text}
        </li>
      ))}
    </ul>
  );
}

/** What happened to the last recording. */
export function RecorderMessage({ result, onDelete }: { result: RecorderResult | null; onDelete?: (sampleId: string) => void }) {
  if (!result) return null;
  if (result.kind === "error") {
    return (
      <div className="rec-message rec-message--bad" role="alert">
        {result.message}
      </div>
    );
  }
  if (result.kind === "rejected") {
    return (
      <div className="rec-message rec-message--bad" role="status">
        <strong>Not saved.</strong> {result.issues.map((issue) => SAMPLE_ISSUE_TEXT[issue]).join(". ")}. Try again.
      </div>
    );
  }
  const { quality } = result.sample;
  const tone = quality.grade === "good" ? "ok" : quality.grade === "ok" ? "warn" : "bad";
  return (
    <div className={`rec-message rec-message--${tone}`} role="status">
      <div>
        <strong>
          Saved · {quality.grade === "good" ? "Good" : quality.grade === "ok" ? "OK" : "Poor"} ({quality.score})
        </strong>
        {quality.issues.length > 0 && <span> · {quality.issues.map((issue) => SAMPLE_ISSUE_TEXT[issue]).join(". ")}</span>}
      </div>
      {onDelete && (
        <button type="button" className="btn btn--small" onClick={() => onDelete(result.sample.id)}>
          Delete it
        </button>
      )}
    </div>
  );
}
