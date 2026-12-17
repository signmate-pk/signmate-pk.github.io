/**
 * Wires live recognition to the sentence bar while the Translate screen is open:
 * accepted words → sentence; pause or end gesture → transcript; Space speak, Backspace undo, Esc clear.
 */
import { useEffect } from "react";
import { MIN_AGREEMENT, REPEAT_COOLDOWN_MS } from "../config/engine";
import { shortcutAllowed } from "../lib/shortcuts";
import { sentences } from "../language/sentence";
import { speak } from "../language/speech";
import { getSettings, useSettings } from "../state/settings";
import { library, useLibrary } from "../storage/useLibrary";
import { recognizer } from "./client";
import { live } from "./live";

/** Speaks the current sentence, or the last finished one when nothing is being signed. */
export function speakCurrent(): void {
  const snapshot = sentences.getSnapshot();
  const text = snapshot.english || snapshot.transcript.at(-1)?.english || "";
  const { voiceUri, speechRate } = getSettings();
  speak(text, { voiceUri, rate: speechRate });
}

export function useLiveTranslation(): void {
  useLibrary(); // the word names come from the library
  const settings = useSettings();

  useEffect(() => {
    const letters = settings.signSet === "letters";
    live.options = {
      threshold: settings.recognitionThreshold,
      minAgreement: MIN_AGREEMENT,
      // Spelled words repeat letters (HELLO, BILL): each held letter counts, however soon after the last.
      cooldownMs: letters ? 0 : REPEAT_COOLDOWN_MS,
      endGesture: settings.endGesture,
      bestGuess: true, // add the top word even when unsure; "?" only when nothing matched
    };
    sentences.pauseMs = settings.sentencePauseMs;
    recognizer.setOptions({ mirrored: settings.mirroredSigning, alphabet: letters });
  }, [settings.recognitionThreshold, settings.endGesture, settings.sentencePauseMs, settings.mirroredSigning, settings.signSet]);

  useEffect(() => {
    live.start();
    const offDecision = live.onDecision(({ decision, at }) => {
      if (decision.kind !== "accepted") return;
      const word = library.getWord(decision.wordId);
      sentences.add({ wordId: decision.wordId, word: word?.word ?? decision.wordId, confidence: decision.confidence, at });
    });
    const offEnd = live.onSentenceEnd(() => sentences.finish("gesture", performance.now()));
    const offFinish = sentences.onFinish((sentence) => {
      const current = getSettings();
      if (current.autoSpeak) speak(sentence.english, { voiceUri: current.voiceUri, rate: current.speechRate });
    });
    const timer = window.setInterval(() => sentences.tick(performance.now(), live.busy), 150);
    const onKey = (event: KeyboardEvent) => {
      if (!shortcutAllowed(event)) return;
      if (event.key === " ") {
        event.preventDefault();
        speakCurrent();
      } else if (event.key === "Backspace") {
        event.preventDefault();
        sentences.undo();
      } else if (event.key === "Escape") {
        sentences.clear();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      live.stop();
      offDecision();
      offEnd();
      offFinish();
      window.clearInterval(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
}
