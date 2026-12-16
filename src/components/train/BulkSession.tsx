import { Pause, Play, Redo2, SkipForward, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { shortcutAllowed } from "../../lib/shortcuts";
import { library, useLibrary } from "../../storage/useLibrary";
import type { Settings } from "../../state/settings";
import { useRecorder } from "../../training/useRecorder";
import { CameraStage } from "../CameraStage";
import { QualityChecklist, RecorderMessage, RecordingOverlay } from "./RecordingParts";

const PAUSE_AFTER_REJECTIONS = 3;

/**
 * Bulk record mode: goes through a list of words one by one, recording until each has `target`
 * samples. Countdown → sign → next, hands-free. Space pauses, S skips, Backspace redoes, Esc exits.
 */
export function BulkSession({ wordIds, settings, onExit }: { wordIds: readonly string[]; settings: Settings; onExit: () => void }) {
  useLibrary(); // re-render when sample counts change
  const target = settings.samplesTarget;
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [recorded, setRecorded] = useState<{ sampleId: string; wordId: string }[]>([]);
  const rejections = useRef(0);

  const finished = index >= wordIds.length;
  const current = finished ? null : (library.getWord(wordIds[index]) ?? null);

  const recorder = useRecorder({
    word: current,
    durationMs: settings.recordDurationMs,
    countdownStepMs: settings.countdownStepMs,
    onFinished: (result) => {
      if (result.kind === "saved") {
        rejections.current = 0;
        setNotice(null);
        setRecorded((list) => [...list, { sampleId: result.sample.id, wordId: result.wordId }]);
      } else if (result.kind === "rejected") {
        rejections.current += 1;
        if (rejections.current >= PAUSE_AFTER_REJECTIONS) {
          rejections.current = 0;
          setPaused(true);
          setNotice(`Paused: no usable sign was seen ${PAUSE_AFTER_REJECTIONS} times in a row. Press Resume when ready.`);
        }
      } else {
        setPaused(true);
        setNotice(result.message);
      }
    },
  });
  const { phase, start, cancel, result } = recorder;

  // Move on when the current word is complete (or was deleted meanwhile).
  useEffect(() => {
    if (!finished && (!current || current.samplesCount >= target)) setIndex((i) => i + 1);
  }, [finished, current, target]);

  // Hands-free: start the next recording shortly after the previous one.
  useEffect(() => {
    if (paused || finished || !current || phase !== "idle" || current.samplesCount >= target) return;
    const id = window.setTimeout(() => void start(), result ? 900 : 600);
    return () => window.clearTimeout(id);
  }, [paused, finished, current, phase, result, start, target]);

  const togglePause = () => {
    if (!paused) cancel();
    setPaused(!paused);
    setNotice(null);
    rejections.current = 0;
  };
  const skip = () => {
    cancel();
    setIndex((i) => i + 1);
  };
  const redo = () => {
    const last = recorded.at(-1);
    if (!last) return;
    cancel();
    setRecorded((list) => list.slice(0, -1));
    void library.deleteSample(last.sampleId);
    const position = wordIds.indexOf(last.wordId);
    if (position >= 0) setIndex(position);
  };

  const keys = useRef({ togglePause, skip, redo, onExit });
  useEffect(() => {
    keys.current = { togglePause, skip, redo, onExit };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!shortcutAllowed(event)) return;
      const actions: Record<string, () => void> = {
        " ": keys.current.togglePause,
        s: keys.current.skip,
        S: keys.current.skip,
        Backspace: keys.current.redo,
        Escape: keys.current.onExit,
      };
      const action = actions[event.key];
      if (action) {
        event.preventDefault();
        action();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (finished) {
    const words = new Set(recorded.map((item) => item.wordId)).size;
    return (
      <section className="bulk bulk--done card">
        <h2>Bulk recording complete</h2>
        <p className="muted">
          You recorded {recorded.length} samples for {words} {words === 1 ? "word" : "words"} in this session.
        </p>
        <button type="button" className="btn btn--primary" onClick={onExit}>
          Back to the studio
        </button>
      </section>
    );
  }

  const progress = wordIds.length > 0 ? index / wordIds.length : 0;
  return (
    <section className="bulk" aria-label="Bulk recording">
      <header className="bulk__head">
        <div className="bulk__status">
          <strong>
            Word {index + 1} of {wordIds.length}
          </strong>
          <span className="muted">
            {" "}
            · {recorded.length} {recorded.length === 1 ? "sample" : "samples"} recorded this session
          </span>
        </div>
        <div className="progress" aria-hidden="true">
          <div className="progress__fill" style={{ width: `${progress * 100}%` }} />
        </div>
        <button type="button" className="btn btn--small" onClick={onExit}>
          <X aria-hidden="true" /> Exit <kbd>Esc</kbd>
        </button>
      </header>

      <div className="bulk__body">
        <div className="bulk__word card">
          {current && (
            <>
              <p className="bulk__label">Sign this</p>
              <div className="gloss gloss--huge">
                {current.emoji && <span className="gloss__emoji">{current.emoji}</span>}
                {current.word.toUpperCase()}
              </div>
              <p className="muted">
                {current.category} · {current.oneOrTwoHanded === "two" ? "two hands" : "one hand"} · sample{" "}
                {Math.min(current.samplesCount + 1, target)} of {target}
              </p>
              <QualityChecklist hands={current.oneOrTwoHanded} />
            </>
          )}
          {notice && (
            <div className="rec-message rec-message--warn" role="status">
              {notice}
            </div>
          )}
          <RecorderMessage result={result} />
          <div className="bulk__controls">
            <button type="button" className="btn btn--primary" onClick={togglePause}>
              {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />} {paused ? "Resume" : "Pause"} <kbd>Space</kbd>
            </button>
            <button type="button" className="btn" onClick={skip}>
              <SkipForward aria-hidden="true" /> Skip word <kbd>S</kbd>
            </button>
            <button type="button" className="btn" onClick={redo} disabled={recorded.length === 0}>
              <Redo2 aria-hidden="true" /> Redo last <kbd>⌫</kbd>
            </button>
          </div>
        </div>
        <div className="bulk__camera">
          <CameraStage requireBothHands={current?.oneOrTwoHanded === "two"} maxHeight="min(62dvh, 36rem)">
            <RecordingOverlay phase={phase} count={recorder.count} durationMs={settings.recordDurationMs} />
            {paused && <div className="rec-overlay rec-overlay--paused">Paused</div>}
          </CameraStage>
        </div>
      </div>
    </section>
  );
}
