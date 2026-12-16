import { HeartPulse, Phone, Siren, Stethoscope, Volume2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { EMERGENCY_PHRASES, type EmergencyPhrase } from "../language/emergency";
import { speak } from "../language/speech";
import { getSettings, useSettings } from "../state/settings";
import { Dialog } from "./Dialog";

const ICONS: Record<string, ReactNode> = {
  help: <Siren aria-hidden="true" />,
  doctor: <Stethoscope aria-hidden="true" />,
  pain: <HeartPulse aria-hidden="true" />,
  "call-family": <Phone aria-hidden="true" />,
};

function say(phrase: EmergencyPhrase): void {
  const { voiceUri, speechRate } = getSettings();
  speak(phrase.speech, { voiceUri, rate: Math.min(speechRate, 1) });
}

/** The chosen phrase, as big as the screen allows, for anyone nearby to read. */
function EmergencyDisplay({ phrase, onClose }: { phrase: EmergencyPhrase; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const urdu = useSettings().subtitleLanguage === "ur";
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="emergency-display"
      aria-label={phrase.display}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="emergency-display__body">
        <span className="emergency-display__icon">{ICONS[phrase.id]}</span>
        <p className="emergency-display__text">{phrase.display}</p>
        {urdu && (
          <p className="emergency-display__urdu" lang="ur" dir="rtl">
            {phrase.urdu}
          </p>
        )}
        <div className="emergency-display__actions">
          <button type="button" className="btn emergency-display__button" onClick={() => say(phrase)}>
            <Volume2 aria-hidden="true" /> Say it again
          </button>
          <button type="button" className="btn emergency-display__button" onClick={onClose}>
            <X aria-hidden="true" /> Close
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Red button in the top bar: one tap to an emergency phrase, spoken and shown full screen. */
export function EmergencyButton() {
  const [picking, setPicking] = useState(false);
  const [shown, setShown] = useState<EmergencyPhrase | null>(null);
  const choose = (phrase: EmergencyPhrase) => {
    setPicking(false);
    setShown(phrase);
    say(phrase);
  };
  return (
    <>
      <button type="button" className="emergency-button" onClick={() => setPicking(true)} aria-label="Emergency phrases">
        <Siren aria-hidden="true" />
        <span>Emergency</span>
      </button>
      {picking && (
        <Dialog title="Emergency" onClose={() => setPicking(false)}>
          <p className="muted">Tap a phrase: it is spoken aloud and shown in large letters.</p>
          <div className="emergency-grid">
            {EMERGENCY_PHRASES.map((phrase) => (
              <button key={phrase.id} type="button" className="emergency-choice" onClick={() => choose(phrase)}>
                {ICONS[phrase.id]}
                <span className="emergency-choice__label">{phrase.label}</span>
                <span className="emergency-choice__text">“{phrase.speech}”</span>
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {shown && (
        <EmergencyDisplay
          phrase={shown}
          onClose={() => {
            window.speechSynthesis?.cancel();
            setShown(null);
          }}
        />
      )}
    </>
  );
}
