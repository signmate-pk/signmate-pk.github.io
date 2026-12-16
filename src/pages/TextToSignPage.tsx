import { LoaderCircle, Mic, MicOff, Send } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore, type FormEvent } from "react";
import { hasRecording, resolvePlan, type ResolvedItem } from "../avatar/plan";
import { Player } from "../avatar/player";
import { AvatarStage } from "../components/avatar/AvatarStage";
import { routeHref } from "../app/router";
import { shortcutAllowed } from "../lib/shortcuts";
import { useSpeechInput } from "../language/speechInput";
import { buildLexicon, tokenize } from "../language/tokenizer";
import { useLibrary } from "../storage/useLibrary";

const EXAMPLES = ["Hello, how are you?", "My name is Sam", "Where is the bathroom?", "I want water please", "Thank you, see you tomorrow"];

/** One player for the page's lifetime (kept across re-renders). */
const player = new Player();

function WordChips({ items, current }: { items: readonly ResolvedItem[]; current: number }) {
  return (
    <ol className="word-chips" aria-label="Signs">
      {items.map((resolved, i) => (
        <li key={i}>
          <button
            type="button"
            className={`word-chip word-chip--${resolved.status}${i === current ? " word-chip--current" : ""}${resolved.missingLetters.length ? " word-chip--missing" : ""}`}
            onClick={() => {
              player.seekItem(i);
              player.play();
            }}
            aria-current={i === current ? "true" : undefined}
            title={
              resolved.status === "spelled"
                ? resolved.item.kind === "spell" && resolved.item.reason === "not-recorded"
                  ? "No recording of this sign yet: fingerspelled"
                  : "Not in the vocabulary: fingerspelled"
                : "Recorded sign"
            }
          >
            {resolved.item.label}
            {resolved.status === "spelled" && <span className="word-chip__tag">spelled</span>}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Text → Sign: type or speak English; the avatar signs it with the recorded signs, word by word. */
export function TextToSignPage() {
  const snapshot = useLibrary();
  const state = useSyncExternalStore(player.subscribe, player.getState);
  const [text, setText] = useState("");
  const [items, setItems] = useState<ResolvedItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [shownText, setShownText] = useState("");
  const lexicon = useMemo(() => buildLexicon(snapshot.words), [snapshot.words]);
  const recorded = useMemo(() => snapshot.words.filter((word) => word.samplesCount > 0).length, [snapshot.words]);

  const show = async (input: string) => {
    const value = input.trim();
    if (!value || snapshot.status.state !== "ready") return;
    setBusy(true);
    try {
      const resolved = await resolvePlan(tokenize(value, lexicon, { hasSign: hasRecording(snapshot.words) }), lexicon);
      setItems(resolved.items);
      setShownText(value);
      player.load(resolved.timeline, true);
    } finally {
      setBusy(false);
    }
  };

  const speech = useSpeechInput((heard, final) => {
    setText(heard);
    if (final) void show(heard);
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!shortcutAllowed(event) || player.getState().itemCount === 0) return;
      if (event.key === " ") {
        event.preventDefault();
        player.toggle();
      } else if (event.key === "ArrowRight") player.next();
      else if (event.key === "ArrowLeft") player.previous();
      else if (event.key === "r" || event.key === "R") player.replay();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      player.pause();
    };
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void show(text);
  };

  const signed = items.filter((item) => item.status === "sign").length;
  const spelled = items.length - signed;
  const missing = [...new Set(items.flatMap((item) => item.missingLetters))].sort();

  return (
    <div className="text-to-sign">
      <div className="page-head">
        <h1>Text → Sign</h1>
        <p className="muted">
          Type or say a sentence. The avatar replays your recorded {snapshot.languageName} signs one by one, in English word order;
          words without a sign are fingerspelled.
        </p>
      </div>

      <div className="text-to-sign__grid">
        <section className="card text-input" aria-label="Your sentence">
          <form onSubmit={submit} className="text-input__form">
            <label htmlFor="text-to-sign-input" className="field__label">
              Sentence
            </label>
            <textarea
              id="text-to-sign-input"
              className="input text-input__area"
              rows={3}
              value={text}
              maxLength={300}
              placeholder="e.g. Hello, my name is Sam"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void show(text);
                }
              }}
            />
            <div className="row gap-sm">
              <button type="submit" className="btn btn--primary" disabled={!text.trim() || busy}>
                {busy ? <LoaderCircle className="spin" aria-hidden="true" /> : <Send aria-hidden="true" />} Show signs
              </button>
              <button
                type="button"
                className={`btn${speech.listening ? " btn--record-active" : ""}`}
                onClick={() => (speech.listening ? speech.stop() : speech.start())}
                disabled={!speech.available}
                title={!speech.supported ? "This browser has no speech input" : !speech.online ? "Speech input needs internet" : "Speak a sentence"}
              >
                {speech.available ? <Mic aria-hidden="true" /> : <MicOff aria-hidden="true" />}
                {speech.listening ? "Listening… stop" : "Speak"}
              </button>
            </div>
            <p className="field__hint">
              {speech.error ??
                (speech.supported
                  ? speech.online
                    ? "Speaking uses Chrome's online speech service. Typing works offline."
                    : "Offline: speech input is unavailable, typing works."
                  : "This browser has no speech input; type instead.")}
            </p>
          </form>
          <div className="examples">
            <span className="examples__label">Try</span>
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                className="chip"
                onClick={() => {
                  setText(example);
                  void show(example);
                }}
              >
                {example}
              </button>
            ))}
          </div>
          {recorded === 0 && snapshot.status.state === "ready" && (
            <p className="rec-message rec-message--warn">
              No signs are recorded yet, so there is nothing to replay. Record signs (and the alphabet, for fingerspelling) in the{" "}
              <a href={routeHref("train")}>Training Studio</a>.
            </p>
          )}
        </section>

        <section className="card avatar-card" aria-label="Signing avatar">
          <AvatarStage player={player} items={items} />
        </section>
      </div>

      {items.length > 0 && (
        <section className="card" aria-label="Sign sequence">
          <header className="card__header">
            <h2>“{shownText}”</h2>
            <span className="badge">
              {signed} signed · {spelled} fingerspelled
            </span>
          </header>
          <WordChips items={items} current={state.item} />
          <p className="card__footnote">
            Shown in English word order, one sign per word (not full ASL grammar). Click a word to play from there. Keys: Space
            play/pause, ← → step, R replay.
            {missing.length > 0 && (
              <>
                {" "}
                <strong>No recording yet for {missing.join(", ")}</strong>: those letters show as cards. Record them in the Training
                Studio (Alphabet / Numbers).
              </>
            )}
          </p>
        </section>
      )}
    </div>
  );
}
