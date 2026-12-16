import { Circle, Pencil, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { library, useSamples } from "../../storage/useLibrary";
import type { Settings } from "../../state/settings";
import { useRecorder } from "../../training/useRecorder";
import { shortcutAllowed } from "../../lib/shortcuts";
import { measuredHandedness, type WordRecord } from "../../vocabulary/types";
import { CameraStage } from "../CameraStage";
import { PersonalBadge, personalTitle } from "../PersonalBadge";
import { QualityChecklist, RecorderMessage, RecordingOverlay } from "./RecordingParts";
import { SampleGallery } from "./SampleGallery";

const HANDS_TEXT = { one: "One hand", two: "Two hands" } as const;

/** One word: live camera with recording controls, quality check and all its samples. */
export function WordWorkspace({
  word,
  personal,
  settings,
  onEdit,
  onDelete,
}: {
  word: WordRecord;
  /** How many of its samples are the user's own (the rest are starter recordings). */
  personal: number;
  settings: Settings;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const samples = useSamples(word.id, word.samplesCount);
  const [latestId, setLatestId] = useState<string | null>(null);
  const recorder = useRecorder({
    word,
    durationMs: settings.recordDurationMs,
    countdownStepMs: settings.countdownStepMs,
    onFinished: (result) => {
      if (result.kind === "saved") setLatestId(result.sample.id);
    },
  });
  const { phase, start, cancel, result, clearResult } = recorder;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!shortcutAllowed(event)) return;
      if ((event.key === "r" || event.key === "R") && phase === "idle") {
        event.preventDefault();
        void start();
      } else if (event.key === "Escape" && phase !== "idle") {
        cancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, start, cancel]);

  const deleteSample = (sampleId: string) => {
    if (result?.kind === "saved" && result.sample.id === sampleId) clearResult();
    void library.deleteSample(sampleId);
  };

  const measured = measuredHandedness(word);
  const fixHands = () => {
    if (!measured) return;
    void library.updateWord(word.id, {
      word: word.word,
      category: word.category,
      synonyms: word.synonyms,
      oneOrTwoHanded: measured,
      emoji: word.emoji,
    });
  };

  return (
    <section className="workspace" aria-label={`Recording ${word.word}`}>
      <header className="workspace__head">
        <div className="workspace__title">
          <h2 className="gloss">
            {word.emoji && <span className="gloss__emoji">{word.emoji}</span>}
            {word.word.toUpperCase()}
          </h2>
          <div className="workspace__meta">
            <span className="badge">{word.category}</span>
            <span className="badge">{HANDS_TEXT[word.oneOrTwoHanded]}</span>
            {word.builtIn ? null : <span className="badge badge--accent">Your word</span>}
            <PersonalBadge count={personal} total={word.samplesCount} />
            {word.synonyms.length > 0 && <span className="workspace__synonyms">Also: {word.synonyms.join(", ")}</span>}
          </div>
        </div>
        <div className="row gap-sm">
          <button type="button" className="btn btn--small" onClick={onEdit}>
            <Pencil aria-hidden="true" /> Edit
          </button>
          <button type="button" className="btn btn--small btn--danger-ghost" onClick={onDelete}>
            <Trash2 aria-hidden="true" /> Delete
          </button>
        </div>
      </header>

      {measured && measured !== word.oneOrTwoHanded && (
        <div className="callout" role="status">
          <span>
            Your recordings use <strong>{measured === "two" ? "two hands" : "one hand"}</strong>, but this word is marked{" "}
            {word.oneOrTwoHanded === "two" ? "two-handed" : "one-handed"}.
          </span>
          <button type="button" className="btn btn--small" onClick={fixHands}>
            Mark as {measured === "two" ? "two-handed" : "one-handed"}
          </button>
        </div>
      )}

      <div className="workspace__recorder">
        <CameraStage requireBothHands={word.oneOrTwoHanded === "two"} maxHeight="min(50dvh, 30rem)">
          <RecordingOverlay phase={phase} count={recorder.count} durationMs={settings.recordDurationMs} />
        </CameraStage>
        <div className="workspace__controls">
          <QualityChecklist hands={word.oneOrTwoHanded} />
          {phase === "idle" ? (
            <button type="button" className="btn btn--record" onClick={() => void start()}>
              <Circle aria-hidden="true" /> Record sample <kbd>R</kbd>
            </button>
          ) : (
            <button type="button" className="btn btn--record-active" onClick={cancel}>
              Cancel <kbd>Esc</kbd>
            </button>
          )}
          <p className="workspace__hint">
            A 3-2-1 countdown, then sign {word.word.toUpperCase()} once. Recording lasts{" "}
            {(settings.recordDurationMs / 1000).toFixed(1)} s and trims itself.
          </p>
          <RecorderMessage result={result} onDelete={deleteSample} />
        </div>
      </div>

      <div className="workspace__samples">
        <h3 className="section-title">
          Samples <span className="section-title__count">{word.samplesCount} / {settings.samplesTarget}</span>
          {word.samplesCount > 0 && (
            <span className="section-title__count" title={personalTitle(personal, word.samplesCount)}>
              {" · "}
              {personal === 0
                ? "all from the starter library, none of yours yet"
                : `${personal} yours${word.samplesCount > personal ? `, ${word.samplesCount - personal} starter` : ""}`}
            </span>
          )}
        </h3>
        <SampleGallery samples={samples} word={word.word} latestId={latestId} mirror={settings.mirror} onDelete={deleteSample} />
      </div>
    </section>
  );
}
