import { useSyncExternalStore } from "react";
import { recognizer } from "../../recognition/client";
import type { ModelComparison } from "../../recognition/retrain";
import { useLibrary } from "../../storage/useLibrary";
import { Dialog } from "../Dialog";

/** Words need at least this many samples to be included in the neural network. */
export const MIN_SAMPLES_FOR_NETWORK = 3;

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

/** Which network is now in use, and why (recognition/retrain.ts). */
export function comparisonText(c: ModelComparison): string {
  const score = `${c.newCorrect} of ${c.examples} for the new network, ${c.currentCorrect} of ${c.examples} for the current one`;
  switch (c.reason) {
    case "no-current-model":
      return "The new network is now in use.";
    case "no-fair-test":
      return c.keepNew
        ? "The new network is now in use (there were no held-out recordings to compare it with the previous one)."
        : "The pre-trained network was kept: there are no held-out recordings of yours to prove the new one is better yet. Record 4+ samples of a few words and retrain.";
    case "better":
      return `The new network is now in use: it did better on held-out recordings (${score}).`;
    case "equal":
      return c.keepNew
        ? `The new network is now in use: it did as well on held-out recordings (${score}).`
        : `The pre-trained network was kept: the new one was not better on held-out recordings (${score}).`;
    case "worse":
      return `The current network was kept: the new one did worse on held-out recordings (${score}).`;
  }
}
const BACKEND_NAMES: Record<string, string> = { webgl: "the graphics chip (WebGL)", wasm: "WebAssembly", cpu: "the CPU" };

/** Train the sequence network on all words with enough samples; progress, cancel and the result. */
export function RetrainDialog({ onClose }: { onClose: () => void }) {
  const training = useSyncExternalStore(recognizer.subscribe, recognizer.getTraining);
  const { words } = useLibrary();
  const eligible = words.filter((word) => word.samplesCount >= MIN_SAMPLES_FOR_NETWORK);
  const samples = eligible.reduce((sum, word) => sum + word.samplesCount, 0);
  const running = training.state === "running";

  const close = () => {
    if (!running) recognizer.dismissTrainingResult();
    onClose();
  };

  let footer;
  if (running) {
    footer = (
      <>
        <button type="button" className="btn" onClick={() => recognizer.cancelTraining()}>
          Cancel training
        </button>
        <button type="button" className="btn btn--primary" onClick={onClose}>
          Continue in background
        </button>
      </>
    );
  } else if (training.state === "done" || training.state === "error") {
    footer = (
      <button type="button" className="btn btn--primary" onClick={close}>
        Close
      </button>
    );
  } else {
    footer = (
      <>
        <button type="button" className="btn" onClick={close}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={() => recognizer.train(MIN_SAMPLES_FOR_NETWORK)} disabled={eligible.length < 2}>
          Start training
        </button>
      </>
    );
  }

  return (
    <Dialog title="Retrain the recognizer" onClose={close} footer={footer}>
      {training.state === "idle" && (
        <>
          <p>
            New words already work through the few-shot recognizer. Training the neural network on top of it makes recognition
            more accurate, especially with many words.
          </p>
          <dl className="info-grid">
            <div>
              <dt>Words included</dt>
              <dd>{eligible.length}</dd>
            </div>
            <div>
              <dt>Samples</dt>
              <dd>{samples}</dd>
            </div>
          </dl>
          <p className="muted">
            Words need {MIN_SAMPLES_FOR_NETWORK}+ samples to be included. Your own recordings count more than the starter
            library&apos;s. For words with 4+ of your own samples, the newest is held back to measure accuracy honestly; the new network
            replaces the current one only if it does at least as well there (the pre-trained one only if it does better). Training
            runs in the background; you can keep using SignBridge.
          </p>
          {eligible.length < 2 && <p className="form__error">Record at least {MIN_SAMPLES_FOR_NETWORK} samples for 2 or more words first.</p>}
        </>
      )}

      {running && (
        <div className="training">
          <p>
            {training.progress
              ? `Epoch ${training.progress.epoch} (stops early when it stops improving)`
              : "Preparing the training data…"}
          </p>
          <div className="progress" aria-hidden="true">
            <div
              className="progress__fill"
              style={{ width: `${training.progress ? (training.progress.epoch / training.progress.epochs) * 100 : 2}%` }}
            />
          </div>
          {training.progress && (
            <dl className="info-grid">
              <div>
                <dt>Training accuracy</dt>
                <dd>{percent(training.progress.accuracy)}</dd>
              </div>
              <div>
                <dt>Held-out accuracy</dt>
                <dd>{training.progress.validationAccuracy === null ? "—" : percent(training.progress.validationAccuracy)}</dd>
              </div>
              <div>
                <dt>Time</dt>
                <dd>{(training.progress.elapsedMs / 1000).toFixed(0)} s</dd>
              </div>
            </dl>
          )}
        </div>
      )}

      {training.state === "done" && (
        <div className="training">
          <p className="rec-message rec-message--ok">
            Trained on {training.summary.classes.length} words ({training.summary.sampleCount} samples) in{" "}
            {(training.summary.ms / 1000).toFixed(0)} s using {BACKEND_NAMES[training.summary.backend] ?? training.summary.backend}.
          </p>
          <p className={training.summary.comparison.keepNew ? "rec-message rec-message--ok" : "rec-message rec-message--warn"}>
            {comparisonText(training.summary.comparison)}
          </p>
          <dl className="info-grid">
            <div>
              <dt>Held-out accuracy</dt>
              <dd>{training.summary.validationAccuracy === null ? "not measured" : percent(training.summary.validationAccuracy)}</dd>
            </div>
            <div>
              <dt>Held-out samples</dt>
              <dd>{training.summary.validationCount}</dd>
            </div>
            <div>
              <dt>Training accuracy</dt>
              <dd>{percent(training.summary.trainAccuracy)}</dd>
            </div>
          </dl>
          <p className="muted">
            {training.summary.validationAccuracy === null
              ? "Record 4+ samples per word so SignBridge can hold one back and measure accuracy."
              : "Held-out accuracy is measured on recordings the network never saw, from the same signers. Accuracy for new people is usually lower: record samples from several people."}
          </p>
        </div>
      )}

      {training.state === "error" && (
        <p className={training.cancelled ? "rec-message rec-message--warn" : "form__error"}>{training.message}</p>
      )}
    </Dialog>
  );
}
