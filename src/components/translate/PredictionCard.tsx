import { HelpCircle, LibraryBig, LoaderCircle } from "lucide-react";
import { useSyncExternalStore } from "react";
import { routeHref } from "../../app/router";
import { recognizer } from "../../recognition/client";
import type { WordScore } from "../../recognition/combine";
import { emptyLibraryNotice } from "../../recognition/emptyLibrary";
import { live } from "../../recognition/live";
import { library } from "../../storage/useLibrary";
import { ConfidenceBar } from "../ui";

const wordName = (wordId: string) => (library.getWord(wordId)?.word ?? wordId).toUpperCase();
const percent = (value: number) => `${Math.round(value * 100)}%`;

function Guesses({ items, label }: { items: readonly WordScore[]; label: string }) {
  if (items.length === 0) return null;
  return (
    <div className="guesses">
      <span className="guesses__label">{label}</span>
      <ol className="guesses__list">
        {items.slice(0, 3).map((item) => (
          <li key={item.wordId} className="guess">
            <span className="guess__word">{wordName(item.wordId)}</span>
            <ConfidenceBar value={item.score} color="var(--accent)" label={`${wordName(item.wordId)} confidence`} />
            <span className="guess__value">{percent(item.score)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The current word with its confidence and the top 3 guesses. */
export function PredictionCard() {
  const state = useSyncExternalStore(live.subscribe, live.getState);
  const status = useSyncExternalStore(recognizer.subscribe, recognizer.getStatus);
  const recent = state.last;
  const empty = emptyLibraryNotice(status);

  let body;
  if (status.state === "error") {
    body = (
      <div className="prediction__empty" role="alert">
        <strong>The recognizer could not start.</strong>
        <span className="muted">{status.message}</span>
      </div>
    );
  } else if (status.state === "starting") {
    body = (
      <div className="prediction__empty">
        <LoaderCircle className="spin" aria-hidden="true" /> Loading your recorded signs…
      </div>
    );
  } else if (empty) {
    body = (
      <div className="prediction__empty prediction__empty--library" role="status">
        <strong>{empty.title}</strong>
        <span className="muted">{empty.why}</span>
        <ol className="prediction__steps">
          {empty.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <a className="btn btn--small btn--primary prediction__cta" href={routeHref("train")}>
          <LibraryBig aria-hidden="true" /> Open the Training Studio
        </a>
      </div>
    );
  } else if (state.phase === "signing" || state.phase === "thinking") {
    body = (
      <>
        <div className="prediction__word prediction__word--live" aria-live="off">
          <span className="prediction__pulse" aria-hidden="true" />
          {state.phase === "signing" ? "Reading your sign…" : "Recognizing…"}
        </div>
        <Guesses items={state.preview ?? []} label="So far" />
      </>
    );
  } else if (recent) {
    const { decision } = recent;
    const accepted = decision.kind === "accepted" || decision.kind === "repeat";
    body = (
      <>
        <div className={`prediction__word${accepted ? "" : " prediction__word--unsure"}`} aria-live="polite">
          {accepted ? wordName(decision.wordId) : <HelpCircle aria-label="Not sure" />}
        </div>
        <div className="prediction__confidence">
          <ConfidenceBar value={decision.confidence} color={accepted ? "var(--accent)" : "var(--warn)"} label="Confidence" />
          <span>{percent(decision.confidence)}</span>
        </div>
        {decision.kind === "unsure" && (
          <p className="prediction__note">
            {decision.reason === "unstable"
              ? "Not sure: the sign looked different at its start and end. Try again."
              : decision.reason === "no-match"
                ? "This did not look like any recorded sign."
                : "Not sure enough to add it. Best guesses:"}
          </p>
        )}
        {decision.kind === "repeat" && <p className="prediction__note">Same word again too quickly: not added twice.</p>}
        <Guesses items={decision.top} label="Top 3" />
      </>
    );
  } else {
    body = (
      <div className="prediction__empty">
        <strong>Ready. Start signing.</strong>
        <span className="muted">Raise your hands; each sign is detected automatically. Pause to finish a sentence.</span>
      </div>
    );
  }

  return (
    <section className="card prediction" aria-labelledby="prediction-title">
      <header className="card__header">
        <h2 id="prediction-title">Recognized sign</h2>
        {recent && <span className="badge">{Math.round(recent.latencyMs)} ms after the sign</span>}
      </header>
      {body}
      {status.state === "ready" && status.templates > 0 && (
        <p className="card__footnote">
          {status.words} words · {status.templates} samples ·{" "}
          {status.modelClasses.length > 0
            ? `network trained on ${status.modelClasses.length} words${status.modelAccuracy !== null ? ` (${percent(status.modelAccuracy)} on held-out samples)` : ""}`
            : status.modelLoading
              ? "loading the neural network…"
              : "few-shot only (train the network in the Training Studio)"}
        </p>
      )}
    </section>
  );
}
