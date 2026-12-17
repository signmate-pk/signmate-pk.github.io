import { HelpCircle, LibraryBig, LoaderCircle } from "lucide-react";
import { useSyncExternalStore } from "react";
import { routeHref } from "../../app/router";
import { recognizer } from "../../recognition/client";
import type { WordScore } from "../../recognition/combine";
import { emptyLettersNotice, emptyLibraryNotice } from "../../recognition/emptyLibrary";
import { live } from "../../recognition/live";
import { useSettings } from "../../state/settings";
import { library } from "../../storage/useLibrary";
import { SignSetToggle } from "./SignSetToggle";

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
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The current word (the best guess, however low its score) and the top 3 guesses, without percentages. */
export function PredictionCard() {
  const state = useSyncExternalStore(live.subscribe, live.getState);
  const status = useSyncExternalStore(recognizer.subscribe, recognizer.getStatus);
  const letters = useSettings().signSet === "letters";
  const recent = state.last;
  const empty = letters ? emptyLettersNotice(status) : emptyLibraryNotice(status);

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
    // Show a word even when unsure: the best guess, however low its score. "?" only when nothing matched.
    const shownWordId = decision.kind === "unsure" ? decision.top[0]?.wordId : decision.wordId;
    body = (
      <>
        <div className={`prediction__word${shownWordId ? "" : " prediction__word--unsure"}`} aria-live="polite">
          {shownWordId ? wordName(shownWordId) : <HelpCircle aria-label="Not sure" />}
        </div>
        {decision.kind === "unsure" && !shownWordId && <p className="prediction__note">This did not look like any recorded sign.</p>}
        {decision.kind === "repeat" && <p className="prediction__note">Same word again too quickly: not added twice.</p>}
        <Guesses items={decision.top} label="Top 3" />
      </>
    );
  } else if (letters) {
    body = (
      <div className="prediction__empty">
        <strong>Ready. Spell with your hand.</strong>
        <span className="muted">Hold each letter still for a moment, then move to the next. Letters in a row join into one word.</span>
      </div>
    );
  } else {
    body = (
      <div className="prediction__empty">
        <strong>Ready. Start signing.</strong>
        <span className="muted">Raise your hands; each sign is detected automatically. Pause to finish a sentence.</span>
      </div>
    );
  }

  const latency = recent ? `${Math.round(recent.latencyMs)} ms after the sign · ` : "";
  return (
    <section className="card prediction" aria-labelledby="prediction-title">
      <header className="card__header">
        <h2 id="prediction-title">{letters ? "Recognized letter" : "Recognized sign"}</h2>
        <SignSetToggle />
      </header>
      {body}
      {status.state === "ready" && letters && status.letterTemplates > 0 && (
        <p className="card__footnote">
          {latency}
          {status.letters} letters · {status.letterTemplates} samples · matched by the handshape you hold (J and Z by their movement)
          {status.lettersMissing.length > 0 && (
            <>
              {" "}
              · <a href={routeHref("train", { word: `letter-${status.lettersMissing[0].toLowerCase()}` })}>Record {status.lettersMissing.join(", ")}</a> to recognize{" "}
              {status.lettersMissing.length === 1 ? "it" : "them"}
            </>
          )}
        </p>
      )}
      {status.state === "ready" && !letters && status.templates > 0 && (
        <p className="card__footnote">
          {latency}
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
