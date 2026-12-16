import { Check, Copy, Delete, Trash2, Volume2 } from "lucide-react";
import { useState, useSyncExternalStore, type CSSProperties } from "react";
import { sentences } from "../../language/sentence";
import { speechSupported } from "../../language/speech";
import { speakCurrent } from "../../recognition/useLiveTranslation";
import { urduSubtitle } from "../../language/subtitles";
import { useSettings } from "../../state/settings";

function useCopy(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const copy = (text: string) => {
    if (!text) return;
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };
  return [copied, copy];
}

/** The sentence being signed: raw signed words plus natural English, with Speak / Undo / Clear / Copy. */
export function SentenceBar() {
  const snapshot = useSyncExternalStore(sentences.subscribe, sentences.getSnapshot);
  const [copied, copy] = useCopy();
  const subtitles = useSettings().subtitleLanguage;
  const empty = snapshot.words.length === 0;
  const last = snapshot.transcript.at(-1);
  const remaining = snapshot.closesAt === null ? 0 : Math.max(0, snapshot.closesAt - performance.now());

  return (
    <section className="card sentence" aria-labelledby="sentence-title">
      <header className="card__header">
        <h2 id="sentence-title">Sentence</h2>
        {!empty && <span className="badge">{snapshot.words.length} {snapshot.words.length === 1 ? "word" : "words"}</span>}
      </header>

      <div className="sentence__english" aria-live="polite">
        {empty ? <span className="muted">{last ? last.english : "Your sentence appears here."}</span> : snapshot.english}
      </div>
      <div className="sentence__gloss" aria-label="Signed words">
        {empty ? (
          <span className="muted">{last ? last.gloss : "Signed words appear here, in sign order."}</span>
        ) : (
          snapshot.words.map((word, i) => (
            <span key={`${word.wordId}-${i}`} className="gloss-chip" title={`${Math.round(word.confidence * 100)}% sure`}>
              {word.word.toUpperCase()}
            </span>
          ))
        )}
      </div>
      {subtitles === "ur" && (empty ? last : snapshot.words.length > 0) && (
        <UrduLine text={urduSubtitle(empty && last ? last.words : snapshot.words)} />
      )}
      {snapshot.closesAt !== null && (
        <div className="sentence__timer" aria-hidden="true">
          <div key={snapshot.closesAt} className="sentence__timer-fill" style={{ "--duration": `${remaining}ms` } as CSSProperties} />
        </div>
      )}

      <div className="sentence__actions">
        <button type="button" className="btn btn--primary" onClick={speakCurrent} disabled={!speechSupported() || (empty && !last)}>
          <Volume2 aria-hidden="true" /> Speak <kbd>Space</kbd>
        </button>
        <button type="button" className="btn" onClick={() => sentences.undo()} disabled={empty}>
          <Delete aria-hidden="true" /> Undo <kbd>⌫</kbd>
        </button>
        <button type="button" className="btn" onClick={() => sentences.clear()} disabled={empty}>
          <Trash2 aria-hidden="true" /> Clear <kbd>Esc</kbd>
        </button>
        <button type="button" className="btn" onClick={() => copy(empty ? (last?.english ?? "") : snapshot.english)} disabled={empty && !last}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </section>
  );
}

/** An Urdu subtitle line (right-to-left, Nastaliq). */
export function UrduLine({ text, small = false }: { text: string; small?: boolean }) {
  return (
    <p className={`urdu${small ? " urdu--small" : ""}`} lang="ur" dir="rtl" title="Urdu, word by word">
      {text}
    </p>
  );
}

/** Every finished sentence of this session. */
export function Transcript() {
  const snapshot = useSyncExternalStore(sentences.subscribe, sentences.getSnapshot);
  const subtitles = useSettings().subtitleLanguage;
  const [copied, copy] = useCopy();
  const items = [...snapshot.transcript].reverse();
  const all = snapshot.transcript.map((sentence) => sentence.english).join("\n");
  return (
    <section className="card transcript" aria-labelledby="transcript-title">
      <header className="card__header">
        <h2 id="transcript-title">Transcript</h2>
        <div className="row gap-sm">
          <button type="button" className="btn btn--small" onClick={() => copy(all)} disabled={items.length === 0}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {copied ? "Copied" : "Copy all"}
          </button>
          <button type="button" className="btn btn--small" onClick={() => sentences.clearTranscript()} disabled={items.length === 0}>
            <Trash2 aria-hidden="true" /> Clear
          </button>
        </div>
      </header>
      {items.length === 0 ? (
        <p className="muted">Finished sentences collect here. A pause or both open palms toward the camera finishes a sentence.</p>
      ) : (
        <ol className="transcript__list">
          {items.map((sentence) => (
            <li key={sentence.id} className="transcript__item">
              <time>{new Date(Date.now() - (performance.now() - sentence.at)).toLocaleTimeString()}</time>
              <div>
                <p className="transcript__english">{sentence.english}</p>
                {subtitles === "ur" && <UrduLine text={urduSubtitle(sentence.words)} small />}
                <p className="transcript__gloss">{sentence.gloss}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
