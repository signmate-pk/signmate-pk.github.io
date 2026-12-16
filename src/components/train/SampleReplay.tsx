import { useEffect, useMemo, useRef, useState } from "react";
import { fitCanvas } from "../../render/bodyView";
import { drawSampleFrame, frameAt, posterFrame, prepareSample } from "../../render/sampleRenderer";
import type { SampleRecord } from "../../storage/types";

const LOOP_PAUSE_MS = 500;

/**
 * A recorded sample replayed as a skeleton. Shows a still frame until hovered or focused, or plays
 * continuously with `autoPlay` (used for the newest sample).
 */
export function SampleReplay({ sample, mirror, autoPlay = false }: { sample: SampleRecord; mirror: boolean; autoPlay?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const prepared = useMemo(() => prepareSample(sample), [sample]);
  const [hovered, setHovered] = useState(false);
  const [size, setSize] = useState(0); // bumps on resize so the still frame is redrawn
  const playing = autoPlay || hovered;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (!box) return;
      fitCanvas(canvas, box.width, box.height);
      setSize(canvas.width * 10_000 + canvas.height);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size === 0) return;
    if (!playing) {
      drawSampleFrame(canvas, prepared, posterFrame(prepared), mirror);
      return;
    }
    let handle = 0;
    const start = performance.now();
    const loop = prepared.durationMs + LOOP_PAUSE_MS;
    const tick = (now: number) => {
      const elapsed = (now - start) % loop;
      drawSampleFrame(canvas, prepared, frameAt(prepared, Math.min(elapsed, prepared.durationMs)), mirror);
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing, prepared, mirror, size]);

  return (
    <canvas
      ref={canvasRef}
      className="sample-replay"
      role="img"
      tabIndex={0}
      aria-label={`Skeleton replay, ${(sample.durationMs / 1000).toFixed(1)} seconds. Hover or focus to play.`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    />
  );
}
