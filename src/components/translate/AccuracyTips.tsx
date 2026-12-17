import { Gauge, LibraryBig } from "lucide-react";
import { routeHref } from "../../app/router";
import { LETTER_IDS, MOTION_LETTERS } from "../../recognition/letters";
import { useSettings } from "../../state/settings";
import { useLibrary } from "../../storage/useLibrary";
import { ACTIVE_WORD_IDS } from "../../vocabulary/active";

/** Recordings of the user's own per word that make it count as "recorded by you" (as the Training Studio badge). */
const OWN_TARGET = 3;

/**
 * How to make recognition more accurate for this signer. The biggest measured gain is the user's own
 * recordings: new signers get about 77 % first guesses right on the 50 words, and 3–5 of their own
 * recordings per word gave about 80 % in the simulation (docs/ACTIVE-VOCABULARY.md). Shows how far the
 * user is. Hidden in kiosk mode, where visitors cannot open the Training Studio.
 */
export function AccuracyTips() {
  const snapshot = useLibrary();
  const { kioskMode } = useSettings();
  if (kioskMode) return null;
  const own = (wordId: string) => snapshot.personal.get(wordId) ?? 0;
  const words = [...ACTIVE_WORD_IDS].filter((id) => own(id) >= OWN_TARGET).length;
  const letters = LETTER_IDS.filter((id) => own(id) >= OWN_TARGET).length;
  const samplesOf = (wordId: string) => snapshot.words.find((word) => word.id === wordId)?.samplesCount ?? 0;
  const motionMissing = [...MOTION_LETTERS].filter((id) => samplesOf(id) === 0);
  return (
    <section className="card accuracy-tips" aria-labelledby="accuracy-tips-title">
      <header className="card__header">
        <h2 id="accuracy-tips-title">
          <Gauge aria-hidden="true" /> Make recognition more accurate
        </h2>
        <span className="badge">
          Recorded by you: {words} of {ACTIVE_WORD_IDS.size} words · {letters} of {LETTER_IDS.length} letters
        </span>
      </header>
      <ol className="accuracy-tips__steps">
        <li>
          <strong>Record yourself.</strong> 3 to 5 samples of each word you use, where you usually sign and in your usual light. Your own recordings
          count more than the built-in ones (about 77% → 80% right first guesses).
        </li>
        <li>
          <strong>Record the letters you spell.</strong> J and Z are drawn in the air and have no built-in recordings, so they are recognized only after
          you record them.
        </li>
        <li>
          <strong>Retrain</strong> in the Training Studio after recording, so the network learns your signing.
        </li>
        <li>
          <strong>When signing:</strong> face the camera with your upper body and both hands in view, in good light, in front of a plain background.
          Hold each letter still for a moment.
        </li>
      </ol>
      <div className="row gap-sm">
        <a className="btn btn--small btn--primary" href={routeHref("train")}>
          <LibraryBig aria-hidden="true" /> Open the Training Studio
        </a>
        {motionMissing.length > 0 && (
          <a className="btn btn--small" href={routeHref("train", { word: motionMissing[0] })}>
            Record {motionMissing.map((id) => id.slice(-1).toUpperCase()).join(" and ")}
          </a>
        )}
        <a className="btn btn--small" href={routeHref("accuracy")}>
          Run the Accuracy Test
        </a>
      </div>
    </section>
  );
}
