import { Hand, MessageSquareText, Mic, MicOff, Send, Trash2, Volume2 } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { SignPlaybackDialog } from "../components/avatar/SignPlaybackDialog";
import { CameraStage } from "../components/CameraStage";
import { UrduLine } from "../components/translate/SentenceBar";
import { SignSetToggle } from "../components/translate/SignSetToggle";
import { conversation, type ChatMessage } from "../conversation/store";
import { sentences } from "../language/sentence";
import { speak } from "../language/speech";
import { useSpeechInput } from "../language/speechInput";
import { urduSubtitle } from "../language/subtitles";
import { live } from "../recognition/live";
import { useLiveTranslation } from "../recognition/useLiveTranslation";
import { getSettings, updateSettings, useSettings } from "../state/settings";
import { Switch } from "../components/ui";

const QUICK_REPLIES = ["Yes", "No", "Please repeat", "Thank you", "Wait a moment", "I understand"];

function sayAloud(text: string): void {
  const { voiceUri, speechRate } = getSettings();
  speak(text, { voiceUri, rate: speechRate });
}

function Bubble({ message, onShowSigns }: { message: ChatMessage; onShowSigns: (text: string) => void }) {
  const urdu = useSettings().subtitleLanguage === "ur";
  const signer = message.from === "signer";
  return (
    <li className={`bubble bubble--${message.from}`}>
      <span className="bubble__who">{signer ? "Signed" : "Said"}</span>
      <p className="bubble__text">{message.text}</p>
      {signer && message.gloss && <p className="bubble__gloss">{message.gloss}</p>}
      {signer && urdu && message.words && <UrduLine text={urduSubtitle(message.words)} small />}
      <div className="bubble__actions">
        {signer ? (
          <button type="button" className="bubble__action" onClick={() => sayAloud(message.text)}>
            <Volume2 aria-hidden="true" /> Speak
          </button>
        ) : (
          <button type="button" className="bubble__action" onClick={() => onShowSigns(message.text)}>
            <Hand aria-hidden="true" /> Show in signs
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * Conversation mode: a Deaf signer (left) and a hearing person (right) share one screen. Signed
 * sentences become chat messages that can be spoken aloud; typed or spoken replies are shown in large
 * text for the signer and can be played in signs.
 */
export function ConversationPage() {
  useLiveTranslation();
  const settings = useSettings();
  const messages = useSyncExternalStore(conversation.subscribe, conversation.getSnapshot);
  const current = useSyncExternalStore(sentences.subscribe, sentences.getSnapshot);
  const liveState = useSyncExternalStore(live.subscribe, live.getState);
  const [text, setText] = useState("");
  const [signsFor, setSignsFor] = useState<string | null>(null);
  const threadRef = useRef<HTMLOListElement>(null);
  const lastReply = [...messages].reverse().find((message) => message.from === "speaker") ?? null;

  // Every finished signed sentence becomes a chat message, spoken for the hearing person.
  useEffect(
    () =>
      sentences.onFinish((sentence) => {
        conversation.add({ from: "signer", text: sentence.english, gloss: sentence.gloss, words: sentence.words });
        const now = getSettings();
        if (now.conversationSpeak && !now.autoSpeak) sayAloud(sentence.english);
      }),
    [],
  );

  useEffect(() => {
    threadRef.current?.lastElementChild?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages.length]);

  const send = (value: string) => {
    if (conversation.add({ from: "speaker", text: value })) setText("");
  };
  const speech = useSpeechInput((heard, final) => {
    setText(heard);
    if (final) send(heard);
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send(text);
  };

  return (
    <div className="conversation">
      <section className="conversation__side conversation__side--signer card" aria-label="Signer">
        <header className="conversation__head">
          <h2>
            <Hand aria-hidden="true" /> Signer
          </h2>
          <div className="row gap-sm">
            <SignSetToggle />
            <span className="badge">{liveState.phase === "signing" ? "Reading signs…" : liveState.phase === "thinking" ? "Recognizing…" : "Sign to talk"}</span>
          </div>
        </header>
        <CameraStage maxHeight="min(44dvh, 26rem)" />
        <div className="conversation__draft" aria-live="polite">
          {current.words.length > 0 ? (
            <>
              <p className="conversation__draft-text">{current.english}</p>
              <p className="bubble__gloss">{current.gloss}</p>
              <div className="row gap-sm">
                <button type="button" className="btn btn--small btn--primary" onClick={() => sentences.finish("manual", performance.now())}>
                  <Send aria-hidden="true" /> Send now
                </button>
                <button type="button" className="btn btn--small" onClick={() => sentences.undo()}>
                  Undo
                </button>
                <button type="button" className="btn btn--small" onClick={() => sentences.clear()}>
                  Clear
                </button>
              </div>
            </>
          ) : (
            <p className="muted">Sign a sentence. It is sent after a short pause, or with both open palms toward the camera.</p>
          )}
        </div>
        <div className="conversation__reply" aria-live="polite">
          <span className="bubble__who">They said</span>
          {lastReply ? (
            <>
              <p className="conversation__reply-text">{lastReply.text}</p>
              <button type="button" className="btn btn--small" onClick={() => setSignsFor(lastReply.text)}>
                <Hand aria-hidden="true" /> Show in signs
              </button>
            </>
          ) : (
            <p className="muted">The hearing person’s words appear here in large text.</p>
          )}
        </div>
      </section>

      <section className="conversation__side conversation__side--speaker card" aria-label="Hearing person">
        <header className="conversation__head">
          <h2>
            <MessageSquareText aria-hidden="true" /> Hearing person
          </h2>
          <div className="row gap-sm">
            <label className="conversation__toggle">
              <Switch label="Speak signed messages aloud" checked={settings.conversationSpeak} onChange={(value) => updateSettings({ conversationSpeak: value })} />
              <span>Speak aloud</span>
            </label>
            <button type="button" className="btn btn--small" onClick={() => conversation.clear()} disabled={messages.length === 0}>
              <Trash2 aria-hidden="true" /> Clear
            </button>
          </div>
        </header>
        <ol ref={threadRef} className="thread" aria-label="Conversation">
          {messages.length === 0 ? (
            <li className="thread__empty muted">The conversation appears here. Signed messages on the left, replies on the right.</li>
          ) : (
            messages.map((message) => <Bubble key={message.id} message={message} onShowSigns={setSignsFor} />)
          )}
        </ol>
        <div className="chips">
          {QUICK_REPLIES.map((reply) => (
            <button key={reply} type="button" className="chip" onClick={() => send(reply)}>
              {reply}
            </button>
          ))}
        </div>
        <form className="conversation__input" onSubmit={submit}>
          <input
            className="input"
            value={text}
            maxLength={300}
            onChange={(event) => setText(event.target.value)}
            placeholder="Type a reply…"
            aria-label="Reply"
          />
          <button
            type="button"
            className={`btn${speech.listening ? " btn--record-active" : ""}`}
            onClick={() => (speech.listening ? speech.stop() : speech.start())}
            disabled={!speech.available}
            title={speech.available ? "Speak a reply" : "Speech input needs internet"}
            aria-label={speech.listening ? "Stop listening" : "Speak a reply"}
          >
            {speech.available ? <Mic aria-hidden="true" /> : <MicOff aria-hidden="true" />}
          </button>
          <button type="submit" className="btn btn--primary" disabled={!text.trim()}>
            <Send aria-hidden="true" /> Send
          </button>
        </form>
        {speech.error && <p className="field__hint">{speech.error}</p>}
      </section>

      {signsFor && <SignPlaybackDialog text={signsFor} onClose={() => setSignsFor(null)} />}
    </div>
  );
}
