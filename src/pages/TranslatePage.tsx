import { CameraStage } from "../components/CameraStage";
import { BodySpaceCard, TrackingCard } from "../components/TrackingPanels";
import { AccuracyTips } from "../components/translate/AccuracyTips";
import { PredictionCard } from "../components/translate/PredictionCard";
import { SentenceBar, Transcript } from "../components/translate/SentenceBar";
import { useLiveTranslation } from "../recognition/useLiveTranslation";

/**
 * Sign → Text. Camera on the left (~60 %), the recognized sign and the sentence on the right,
 * the session transcript and the engineering views below.
 */
export function TranslatePage() {
  useLiveTranslation();
  return (
    <div className="translate-page">
      <div className="translate">
        <div className="translate__camera">
          <CameraStage />
        </div>
        <aside className="translate__side" aria-label="Translation">
          <PredictionCard />
          <SentenceBar />
        </aside>
      </div>
      <div className="translate__below">
        <Transcript />
        <TrackingCard />
        <BodySpaceCard />
        <AccuracyTips />
      </div>
    </div>
  );
}
