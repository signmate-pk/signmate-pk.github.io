import { Pause, Play, Repeat, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { SPEEDS, type Player } from "../../avatar/player";
import { AvatarRenderer } from "../../avatar/renderer";
import { createPose } from "../../avatar/timeline";
import type { ResolvedItem } from "../../avatar/plan";
import { recordDiagnostic } from "../../lib/diagnostics";
import { Segmented } from "../ui";

/** The 3D avatar canvas. Draws only while playing or after a change (idle = no GPU work). */
export function AvatarStage({ player, items }: { player: Player; items: readonly ResolvedItem[] }) {
  const holderRef = useRef<HTMLDivElement>(null);
  const state = useSyncExternalStore(player.subscribe, player.getState);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    // A fresh canvas per mount: a WebGL context released on unmount can never be reused by accident.
    const canvas = document.createElement("canvas");
    canvas.className = "avatar__canvas";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "3D signing avatar");
    holder.appendChild(canvas);
    let renderer: AvatarRenderer;
    try {
      renderer = new AvatarRenderer(canvas);
    } catch (error) {
      recordDiagnostic("error", "avatar", `3D view could not start: ${error instanceof Error ? error.message : String(error)}`);
      canvas.remove();
      setFailed(true);
      return;
    }
    setFailed(false);
    const pose = createPose();
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (!box) return;
      renderer.resize(box.width, box.height);
      player.dirty = true;
    });
    observer.observe(canvas);
    let frame = 0;
    const loop = (now: number) => {
      const timeline = player.getTimeline();
      const time = player.tick(now);
      if (player.getState().playing || player.dirty) {
        const position = timeline ? timeline.sample(time, pose) : timeline;
        if (!position) {
          pose.leftVisible = 0;
          pose.rightVisible = 0;
          pose.poseVisible = 0;
        }
        renderer.update(pose);
        renderer.render();
        if (position && position.item >= 0) player.report(position.item, position.letter, position.card);
        player.dirty = false;
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer.dispose();
      canvas.remove();
    };
  }, [player]);

  const current = state.item >= 0 ? items[state.item] : null;
  let label: ReactNode = null;
  if (current?.item.kind === "spell") {
    label = (
      <span className="avatar__spelled" aria-label={`Fingerspelling ${current.item.label}`}>
        {current.item.letters.map((letter, i) => (
          <span key={i} className={i === state.letter ? "avatar__letter avatar__letter--on" : "avatar__letter"}>
            {letter.char}
          </span>
        ))}
      </span>
    );
  } else if (current) {
    label = current.item.label;
  }

  return (
    <div className="avatar">
      <div className="avatar__stage">
        <div ref={holderRef} className="avatar__holder" />
        {failed && (
          <p className="avatar__hint" role="alert">
            The 3D view could not start on this device (WebGL is unavailable). The word list below still shows each sign.
          </p>
        )}
        {state.card && (
          <div className="avatar__card" role="status">
            <span>{state.card}</span>
            <small>no recording yet</small>
          </div>
        )}
        {state.itemCount === 0 && <p className="avatar__hint">Type a sentence and press Show signs.</p>}
      </div>
      <div className="avatar__label" aria-live="polite">
        {label}
      </div>
      <div className="avatar__controls" role="toolbar" aria-label="Playback">
        <button type="button" className="icon-btn" onClick={() => player.previous()} disabled={state.itemCount === 0} aria-label="Previous word" title="Previous word (←)">
          <SkipBack aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn btn--primary avatar__play"
          onClick={() => player.toggle()}
          disabled={state.itemCount === 0}
          aria-label={state.playing ? "Pause" : "Play"}
        >
          {state.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          {state.playing ? "Pause" : state.ended ? "Play again" : "Play"}
        </button>
        <button type="button" className="icon-btn" onClick={() => player.next()} disabled={state.itemCount === 0} aria-label="Next word" title="Next word (→)">
          <SkipForward aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn" onClick={() => player.replay()} disabled={state.itemCount === 0} aria-label="Replay" title="Replay (R)">
          <RotateCcw aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-pressed={state.loop}
          onClick={() => player.setLoop(!state.loop)}
          aria-label="Loop"
          title="Loop"
        >
          <Repeat aria-hidden="true" />
        </button>
        <Segmented
          label="Speed"
          value={String(state.speed)}
          options={SPEEDS.map((speed) => ({ value: String(speed), label: `${speed}×` }))}
          onChange={(value) => player.setSpeed(Number(value))}
        />
      </div>
    </div>
  );
}
