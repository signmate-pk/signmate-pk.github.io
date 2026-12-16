/**
 * One press of the microphone button, made dependable (no React here, so it is unit-tested):
 *  - **Restarts by itself** when the speech service stops before hearing anything (it gives up after a
 *    few seconds of silence, or is cut off): up to MAX_RESTARTS times, so a slow start is not lost.
 *  - **Steady results:** the words heard are cleaned (cleanTranscript); the same words are not
 *    reported twice; the final text is reported once, never empty; and when the service stops before
 *    its final result (stop pressed early, or a hiccup), the last words heard become the final text
 *    instead of being lost. After an error that ends listening (no permission, no network) they are
 *    left in the box, not sent.
 *  - Events from an older recognition are ignored, and nothing is reported after `dispose()`.
 */
import { MAX_RESTARTS, RESTART_DELAY_MS } from "../config/engine";
import { cleanTranscript } from "./transcript";

interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}

export interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}

export interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

export type RecognitionConstructor = new () => Recognition;

export const ERROR_TEXT: Record<string, string> = {
  network: "Speech input needs an internet connection. Typing works offline.",
  "not-allowed": "Microphone permission is blocked. Allow it from the address bar, or type instead.",
  "service-not-allowed": "This browser does not allow speech input here. Type instead.",
  "no-speech": "No speech heard. Try again closer to the microphone.",
  "audio-capture": "No microphone found.",
};

/** Errors that end listening: trying again at once would fail the same way. */
const FATAL = new Set(["network", "not-allowed", "service-not-allowed", "audio-capture", "language-not-supported", "bad-grammar"]);

/**
 * MAX_RESTARTS: silent restarts per press when nothing was heard yet. RESTART_DELAY_MS: pause before a
 * restart (the service refuses a start right after it ended). Both in config/engine.ts.
 */
export { MAX_RESTARTS, RESTART_DELAY_MS };

export interface SessionEvents {
  onText(text: string, final: boolean): void;
  onListening(listening: boolean): void;
  onError(message: string | null): void;
}

export interface Timers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realTimers: Timers = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

export class SpeechSession {
  private instance: Recognition | null = null;
  /** The user wants to listen (pressed the microphone and has not pressed stop). */
  private wanted = false;
  private disposed = false;
  private restarts = 0;
  private restartTimer: unknown = null;
  /** The latest words heard and not yet final. */
  private pending = "";
  private lastReported: { text: string; final: boolean } | null = null;
  private finalSent = false;
  private lastError: string | null = null;

  constructor(
    private readonly Constructor: RecognitionConstructor,
    private readonly events: SessionEvents,
    private readonly timers: Timers = realTimers,
    private readonly lang = "en-US",
  ) {}

  get listening(): boolean {
    return this.wanted;
  }

  /** The microphone button: start listening for one sentence. */
  start(): void {
    if (this.disposed || this.wanted) return;
    this.wanted = true;
    this.restarts = 0;
    this.pending = "";
    this.lastReported = null;
    this.finalSent = false;
    this.events.onError(null);
    this.events.onListening(true);
    this.open();
  }

  /** The stop button: what was heard so far becomes the final text. */
  stop(): void {
    if (!this.wanted) return;
    this.wanted = false;
    this.cancelRestart();
    if (this.instance) this.instance.stop(); // its end reports the final text
    else this.finish(null);
  }

  /** The page closed: stop at once and report nothing more. */
  dispose(): void {
    this.disposed = true;
    this.wanted = false;
    this.cancelRestart();
    const instance = this.instance;
    this.instance = null;
    if (instance) {
      instance.onresult = null;
      instance.onerror = null;
      instance.onend = null;
      instance.abort();
    }
  }

  private open(): void {
    const instance = new this.Constructor();
    instance.lang = this.lang;
    instance.interimResults = true;
    instance.continuous = false;
    instance.maxAlternatives = 1;
    this.lastError = null;
    instance.onresult = (event) => {
      if (this.instance === instance) this.onResult(event);
    };
    instance.onerror = (event) => {
      if (this.instance === instance) this.lastError = event.error;
    };
    instance.onend = () => {
      if (this.instance === instance) this.onEnd();
    };
    this.instance = instance;
    try {
      instance.start();
    } catch {
      // The service is still busy: treat it as an end without speech (a restart is tried).
      this.onEnd();
    }
  }

  private report(text: string, final: boolean): void {
    if (this.disposed) return;
    if (this.lastReported && this.lastReported.text === text && this.lastReported.final === final) return;
    this.lastReported = { text, final };
    this.events.onText(text, final);
  }

  private onResult(event: RecognitionEvent): void {
    if (this.finalSent) return;
    let text = "";
    for (let i = 0; i < event.results.length; i += 1) text += event.results[i][0].transcript;
    const final = event.results.length > 0 && event.results[event.results.length - 1].isFinal;
    const clean = cleanTranscript(text);
    if (final) {
      if (!clean) return;
      this.finalSent = true;
      this.pending = "";
      this.report(clean, true);
    } else if (clean) {
      this.pending = clean;
      this.report(clean, false);
    }
  }

  private onEnd(): void {
    this.instance = null;
    const error = this.lastError;
    const heardNothing = !this.finalSent && !this.pending;
    if (this.wanted && heardNothing && (error === null || !FATAL.has(error)) && this.restarts < MAX_RESTARTS) {
      this.restarts += 1;
      this.restartTimer = this.timers.setTimeout(() => {
        this.restartTimer = null;
        if (this.wanted && !this.disposed) this.open();
      }, RESTART_DELAY_MS);
      return;
    }
    this.wanted = false;
    this.finish(error);
  }

  /** Listening is over: report what is left and why it stopped. */
  private finish(error: string | null): void {
    if (this.disposed) return;
    const fatal = error !== null && FATAL.has(error);
    if (!this.finalSent && this.pending && !fatal) {
      this.finalSent = true;
      this.report(this.pending, true);
    }
    this.pending = "";
    if (error && error !== "aborted" && !(error === "no-speech" && this.finalSent)) {
      this.events.onError(ERROR_TEXT[error] ?? `Speech input stopped (${error}).`);
    }
    this.events.onListening(false);
  }

  private cancelRestart(): void {
    if (this.restartTimer !== null) this.timers.clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }
}
