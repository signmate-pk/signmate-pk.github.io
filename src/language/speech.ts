/**
 * Text-to-speech with the browser's built-in voices. Windows and macOS ship voices that work offline
 * ("local" voices); those are preferred, so speech keeps working without Wi-Fi.
 *
 * Reliability:
 *  - Long text is spoken in short chunks (sentence by sentence, long sentences split at a comma or a
 *    space). Chrome may stop a single long utterance part-way (about 15 seconds in).
 *  - A watchdog per chunk: if speech never starts (Chrome's speech queue sometimes gets stuck after a
 *    cancel), the queue is cleared and the chunk tried once more; if a chunk never reports its end, the
 *    next one is started anyway, so one stuck chunk does not silence the rest.
 *  - Utterances being spoken are kept referenced: Chrome can lose the end event of one that was
 *    garbage-collected, which used to leave speech stuck.
 */
import { useEffect, useState } from "react";
import { CHARS_PER_SECOND, END_MARGIN_MS, MAX_CHUNK, START_TIMEOUT_MS } from "../config/engine";

// In config/engine.ts: MAX_CHUNK, the longest chunk spoken as one utterance (characters);
// START_TIMEOUT_MS, a chunk that has not started speaking after this long is retried once;
// CHARS_PER_SECOND and END_MARGIN_MS, a slow speaking pace for the end watchdog, plus a margin.
export { MAX_CHUNK, START_TIMEOUT_MS };

export function speechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function availableVoices(): SpeechSynthesisVoice[] {
  return speechSupported() ? window.speechSynthesis.getVoices() : [];
}

/** The chosen voice, else a local English voice, else any English voice, else the default. */
export function pickVoice(voices: readonly SpeechSynthesisVoice[], preferredUri: string | null): SpeechSynthesisVoice | null {
  if (preferredUri) {
    const chosen = voices.find((voice) => voice.voiceURI === preferredUri);
    if (chosen) return chosen;
  }
  const english = voices.filter((voice) => voice.lang.toLowerCase().startsWith("en"));
  return english.find((voice) => voice.localService) ?? english[0] ?? voices.find((voice) => voice.localService) ?? voices[0] ?? null;
}

/** Splits text into chunks of at most `max` characters: sentences, long ones at a comma or a space. */
export function speechChunks(text: string, max = MAX_CHUNK): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const out: string[] = [];
  for (const match of clean.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [clean]) {
    let sentence = match.trim();
    while (sentence.length > max) {
      const comma = sentence.lastIndexOf(", ", max - 1);
      const space = sentence.lastIndexOf(" ", max);
      const cut = comma >= max / 2 ? comma + 1 : space > 0 ? space : max;
      out.push(sentence.slice(0, cut).trim());
      sentence = sentence.slice(cut).trim();
    }
    if (sentence) out.push(sentence);
  }
  return out;
}

/** The longest a chunk may take before the watchdog moves on (ms). */
export function chunkDeadlineMs(chunk: string, rate: number): number {
  return (chunk.length / (CHARS_PER_SECOND * Math.max(0.1, rate))) * 1000 + END_MARGIN_MS;
}

let session = 0;
/** Utterances queued or being spoken (kept referenced so their end events arrive). */
const pending = new Set<SpeechSynthesisUtterance>();

/** Speaks `text`, replacing whatever is being said. Returns false when nothing can be spoken. */
export function speak(text: string, options: { voiceUri: string | null; rate: number }): boolean {
  if (!speechSupported()) return false;
  const chunks = speechChunks(text);
  if (chunks.length === 0) return false;
  const synth = window.speechSynthesis;
  const token = ++session;
  synth.cancel();
  pending.clear();
  const voice = pickVoice(synth.getVoices(), options.voiceUri);
  let retried = false;

  const say = (index: number): void => {
    if (token !== session || index >= chunks.length) return;
    const utterance = new SpeechSynthesisUtterance(chunks[index]);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    utterance.rate = options.rate;
    let started = false;
    let settled = false;
    const settle = (): boolean => {
      if (settled) return false;
      settled = true;
      window.clearTimeout(startTimer);
      window.clearTimeout(endTimer);
      pending.delete(utterance);
      return token === session;
    };
    utterance.onstart = () => {
      started = true;
    };
    utterance.onend = () => {
      if (settle()) say(index + 1);
    };
    utterance.onerror = (event) => {
      // "interrupted" / "canceled": replaced by newer speech (or by the watchdog below): stop here.
      const replaced = event.error === "interrupted" || event.error === "canceled";
      if (settle() && !replaced) say(index + 1);
    };
    const startTimer = window.setTimeout(() => {
      if (settled || started || synth.speaking || token !== session) return;
      // Never started: the browser's speech queue is stuck. Clear it; try this chunk once more.
      settle();
      synth.cancel();
      const again = !retried;
      retried = true;
      say(again ? index : index + 1);
    }, START_TIMEOUT_MS);
    const endTimer = window.setTimeout(() => {
      if (settled || token !== session) return;
      settle();
      synth.cancel();
      say(index + 1);
    }, chunkDeadlineMs(chunks[index], options.rate));
    pending.add(utterance);
    synth.speak(utterance);
  };

  say(0);
  return true;
}

/** Voices load asynchronously in Chrome; this hook updates when they arrive. */
export function useVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => availableVoices());
  useEffect(() => {
    if (!speechSupported()) return;
    const update = () => setVoices(window.speechSynthesis.getVoices());
    update();
    window.speechSynthesis.addEventListener("voiceschanged", update);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", update);
  }, []);
  return voices;
}
