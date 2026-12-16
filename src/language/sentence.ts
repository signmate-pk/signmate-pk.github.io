/**
 * The sentence bar and the transcript: recognized words collect into the current sentence; a pause
 * (default 1.5 s without signing) or the end-of-sentence gesture closes it and moves it to the transcript.
 * Pure logic with an injectable clock (unit-tested); one instance lives for the whole session.
 */
import { DEFAULT_SENTENCE_PAUSE_MS } from "../config/engine";
import { glossToEnglish } from "./glossToEnglish";

export interface SentenceWord {
  wordId: string;
  word: string;
  confidence: number;
  at: number;
}

export interface FinishedSentence {
  id: number;
  words: SentenceWord[];
  /** Signed words in sign order, upper case ("ME GO SCHOOL TOMORROW"). */
  gloss: string;
  english: string;
  at: number;
  reason: "pause" | "gesture" | "manual";
}

export interface SentenceSnapshot {
  words: readonly SentenceWord[];
  gloss: string;
  english: string;
  transcript: readonly FinishedSentence[];
  /** When the current sentence will close by itself (performance time), or null. */
  closesAt: number | null;
}

export function glossOf(words: readonly SentenceWord[]): string {
  return words.map((word) => word.word.toUpperCase()).join(" ");
}

type FinishListener = (sentence: FinishedSentence) => void;

/** Sentences kept in the session transcript. */
export const MAX_TRANSCRIPT = 200;

export class SentenceBuilder {
  private words: SentenceWord[] = [];
  private transcript: FinishedSentence[] = [];
  private lastActivity = 0;
  private nextId = 1;
  private snapshot: SentenceSnapshot = { words: [], gloss: "", english: "", transcript: [], closesAt: null };
  private readonly listeners = new Set<() => void>();
  private readonly finishListeners = new Set<FinishListener>();
  pauseMs = DEFAULT_SENTENCE_PAUSE_MS;

  readonly getSnapshot = (): SentenceSnapshot => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  onFinish(listener: FinishListener): () => void {
    this.finishListeners.add(listener);
    return () => this.finishListeners.delete(listener);
  }

  private publish(): void {
    this.snapshot = {
      words: [...this.words],
      gloss: glossOf(this.words),
      english: glossToEnglish(this.words.map((word) => word.word)),
      transcript: [...this.transcript],
      closesAt: this.words.length > 0 ? this.lastActivity + this.pauseMs : null,
    };
    for (const listener of this.listeners) listener();
  }

  add(word: SentenceWord): void {
    this.words.push(word);
    this.lastActivity = word.at;
    this.publish();
  }

  /** Removes the last word (Backspace). */
  undo(): void {
    if (this.words.length === 0) return;
    this.words.pop();
    this.publish();
  }

  /** Clears the current sentence (Esc). */
  clear(): void {
    if (this.words.length === 0) return;
    this.words = [];
    this.publish();
  }

  clearTranscript(): void {
    this.transcript = [];
    this.publish();
  }

  /** Closes the current sentence and moves it to the transcript. */
  finish(reason: FinishedSentence["reason"], now: number): FinishedSentence | null {
    if (this.words.length === 0) return null;
    const sentence: FinishedSentence = {
      id: this.nextId++,
      words: this.words,
      gloss: glossOf(this.words),
      english: glossToEnglish(this.words.map((word) => word.word)),
      at: now,
      reason,
    };
    // Bounded, so a long exhibition day never grows memory (the oldest sentences scroll away).
    this.transcript = [...this.transcript.slice(-(MAX_TRANSCRIPT - 1)), sentence];
    this.words = [];
    this.publish();
    for (const listener of this.finishListeners) listener(sentence);
    return sentence;
  }

  /**
   * Call regularly. While someone is signing (`busy`: a sign in progress or being classified, or raised
   * hands still moving, live.ts) the pause clock restarts; after `pauseMs` without signing the sentence
   * closes.
   */
  tick(now: number, busy: boolean): void {
    if (this.words.length === 0) return;
    if (busy) {
      if (now - this.lastActivity > 100) {
        this.lastActivity = now;
        this.publish();
      }
      return;
    }
    if (now - this.lastActivity >= this.pauseMs) this.finish("pause", now);
  }
}

export const sentences = new SentenceBuilder();
