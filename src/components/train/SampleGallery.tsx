import { Trash2 } from "lucide-react";
import type { SampleRecord } from "../../storage/types";
import { SAMPLE_ISSUE_TEXT } from "../../training/sampleQuality";
import { SampleReplay } from "./SampleReplay";

const GRADE_TEXT = { good: "Good", ok: "OK", poor: "Poor" } as const;

/** Every recorded sample of a word as a skeleton replay, with its quality and a delete button. */
export function SampleGallery({
  samples,
  word,
  latestId,
  mirror,
  onDelete,
}: {
  samples: SampleRecord[] | null;
  word: string;
  latestId: string | null;
  mirror: boolean;
  onDelete: (sampleId: string) => void;
}) {
  if (samples === null) return <p className="muted">Loading samples…</p>;
  if (samples.length === 0) {
    return (
      <p className="gallery__empty muted">
        No samples yet. Press <kbd>R</kbd> or <strong>Record sample</strong>, then sign {word.toUpperCase()} once.
      </p>
    );
  }
  return (
    <ol className="gallery">
      {samples.map((sample, index) => {
        const { quality } = sample;
        return (
          <li key={sample.id} className={`sample-card sample-card--${quality.grade}`}>
            <SampleReplay sample={sample} mirror={mirror} autoPlay={sample.id === latestId} />
            <div className="sample-card__info">
              <span className="sample-card__title">
                #{index + 1} · {(sample.durationMs / 1000).toFixed(1)} s
              </span>
              <span className={`grade grade--${quality.grade}`}>{GRADE_TEXT[quality.grade]}</span>
              <button
                type="button"
                className="sample-card__delete"
                onClick={() => onDelete(sample.id)}
                aria-label={`Delete sample ${index + 1}`}
                title="Delete this sample"
              >
                <Trash2 aria-hidden="true" />
              </button>
            </div>
            {quality.issues.length > 0 && (
              <p className="sample-card__issues">{quality.issues.map((issue) => SAMPLE_ISSUE_TEXT[issue]).join(" · ")}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
