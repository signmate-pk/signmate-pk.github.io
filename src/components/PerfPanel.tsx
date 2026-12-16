import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { recognizer } from "../recognition/client";
import { live } from "../recognition/live";
import { getEngine, type PerfSnapshot } from "../tracking/engine";

const HISTORY = 60; // 60 samples × 250 ms = last 15 s

function fpsTone(fps: number): "ok" | "warn" | "bad" {
  if (fps >= 27) return "ok";
  if (fps >= 20) return "warn";
  return "bad";
}

function Sparkline({ values }: { values: readonly number[] }) {
  const width = 120;
  const height = 30;
  const max = Math.max(35, ...values);
  const points = values
    .map((value, index) => {
      const x = values.length > 1 ? (index / (HISTORY - 1)) * width : 0;
      const y = height - (value / max) * (height - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const target = height - (30 / max) * (height - 2) - 1;
  return (
    <svg className="sparkline" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <line x1="0" x2={width} y1={target} y2={target} className="sparkline__target" />
      <polyline points={points} className="sparkline__line" />
    </svg>
  );
}

const ms = (value: number) => `${value.toFixed(1)} ms`;

/** Live engineering numbers for judges: speed of every stage, measured, not estimated. */
export function PerfPanel({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<{ perf: PerfSnapshot | null; history: number[] }>({ perf: null, history: [] });

  useEffect(() => {
    const engine = getEngine();
    const tick = () => {
      const perf = engine.getPerf();
      setState((previous) => ({ perf, history: [...previous.history.slice(-(HISTORY - 1)), perf.fps] }));
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, []);

  const { perf, history } = state;
  if (!perf) return null;
  const lastDecision = live.getState().last;
  const rows: [string, string][] = [
    ["Camera delivers", `${perf.cameraFps.toFixed(0)} fps`],
    ["Hand tracking", ms(perf.handMs)],
    [perf.poseEvery > 0 ? `Pose (every ${perf.poseEvery} frames)` : "Pose", perf.poseEvery > 0 ? ms(perf.poseMs) : "off"],
    ["Tracking step", ms(perf.trackMs)],
    ["Drawing", ms(perf.drawMs)],
    [
      perf.latencyFromCapture ? "Latency (capture → screen)" : "Latency (frame → screen)",
      perf.latencyMs === null ? "—" : `${perf.latencyMs.toFixed(0)} ms`,
    ],
    ["Recognition (worker)", recognizer.lastInferenceMs === null ? "—" : ms(recognizer.lastInferenceMs)],
    ["Sign end → word", lastDecision ? `${Math.round(lastDecision.latencyMs)} ms` : "—"],
    ["Resolution", `${perf.resolution} · ${perf.adaptive ? "auto" : "fixed"}`],
    ["Processor", perf.delegate ?? "—"],
    ["Hands / confidence", perf.handScore === null ? "0" : `${perf.hands} · ${Math.round(perf.handScore * 100)}%`],
    ["JS memory", perf.heapMb === null ? "n/a" : `${perf.heapMb.toFixed(0)} MB`],
    ["Frames tracked", `${perf.frames.toLocaleString()}${perf.frameErrors ? ` · ${perf.frameErrors} errors` : ""}`],
  ];

  return (
    <aside className="perf" aria-label="Performance">
      <div className="perf__head">
        <span className="perf__title">Performance</span>
        <button type="button" className="perf__close" onClick={onClose} aria-label="Close performance panel">
          <X aria-hidden="true" />
        </button>
      </div>
      <div className="perf__fps">
        <span className={`perf__fps-value perf__fps-value--${fpsTone(perf.fps)}`}>{perf.fps.toFixed(0)}</span>
        <span className="perf__fps-unit">fps</span>
        <Sparkline values={history} />
      </div>
      <dl className="perf__rows">
        {rows.map(([label, value]) => (
          <div key={label} className="perf__row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}
