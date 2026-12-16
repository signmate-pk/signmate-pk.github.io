import { beforeEach, describe, expect, it } from "vitest";
import { MAX_RESTARTS, RESTART_DELAY_MS, SpeechSession, type Recognition, type RecognitionEvent, type Timers } from "./speechSession";

/** A SpeechRecognition stand-in: the test decides what it hears and when it ends. */
class FakeRecognition implements Recognition {
  static made: FakeRecognition[] = [];
  static failStart = 0;
  lang = "";
  interimResults = false;
  continuous = true;
  maxAlternatives = 0;
  started = false;
  stopped = false;
  aborted = false;
  onresult: ((event: RecognitionEvent) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.made.push(this);
  }
  start(): void {
    if (FakeRecognition.failStart > 0) {
      FakeRecognition.failStart -= 1;
      throw new Error("InvalidStateError");
    }
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
  abort(): void {
    this.aborted = true;
  }
  hear(...parts: [string, boolean][]): void {
    this.onresult?.({ resultIndex: 0, results: parts.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } })) });
  }
  fail(error: string): void {
    this.onerror?.({ error });
  }
  end(): void {
    this.onend?.();
  }
}

class FakeTimers implements Timers {
  private queue: { at: number; callback: () => void; id: number }[] = [];
  private now = 0;
  private next = 1;
  setTimeout(callback: () => void, ms: number): unknown {
    const id = this.next++;
    this.queue.push({ at: this.now + ms, callback, id });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.queue = this.queue.filter((entry) => entry.id !== handle);
  }
  advance(ms: number): void {
    this.now += ms;
    const due = this.queue.filter((entry) => entry.at <= this.now);
    this.queue = this.queue.filter((entry) => entry.at > this.now);
    for (const entry of due) entry.callback();
  }
}

function setup() {
  const texts: [string, boolean][] = [];
  const listening: boolean[] = [];
  const errors: (string | null)[] = [];
  const timers = new FakeTimers();
  const session = new SpeechSession(
    FakeRecognition,
    { onText: (text, final) => texts.push([text, final]), onListening: (on) => listening.push(on), onError: (message) => errors.push(message) },
    timers,
  );
  const current = () => FakeRecognition.made.at(-1) as FakeRecognition;
  return { session, texts, listening, errors, timers, current };
}

beforeEach(() => {
  FakeRecognition.made = [];
  FakeRecognition.failStart = 0;
});

describe("speech input session", () => {
  it("reports words as they come, then the final text once", () => {
    const { session, texts, listening, current } = setup();
    session.start();
    expect(current().started).toBe(true);
    expect(current().continuous).toBe(false);
    current().hear(["where is", false]);
    current().hear(["where is", false]); // the same words again: not reported twice
    current().hear(["where is the bathroom", false]);
    current().hear(["where is the bathroom", true]);
    current().hear(["where is the bathroom", true]);
    current().end();
    expect(texts).toEqual([
      ["Where is", false],
      ["Where is the bathroom", false],
      ["Where is the bathroom", true],
    ]);
    expect(listening).toEqual([true, false]);
  });

  it("cleans the words: no filler sounds, numbers as digits", () => {
    const { session, texts, current } = setup();
    session.start();
    current().hear(["um I am twenty five", true]);
    expect(texts).toEqual([["I am 25", true]]);
  });

  it("restarts by itself when the service stops before hearing anything", () => {
    const { session, texts, listening, errors, timers, current } = setup();
    session.start();
    current().fail("no-speech");
    current().end();
    expect(listening).toEqual([true]); // still listening
    timers.advance(RESTART_DELAY_MS);
    expect(FakeRecognition.made).toHaveLength(2);
    current().hear(["hello", true]);
    current().end();
    expect(texts).toEqual([["Hello", true]]);
    expect(listening).toEqual([true, false]);
    expect(errors).toEqual([null]); // the silent start was not shown as an error
  });

  it(`gives up after ${MAX_RESTARTS} restarts and says why`, () => {
    const { session, listening, errors, timers, current } = setup();
    session.start();
    for (let attempt = 0; attempt <= MAX_RESTARTS; attempt += 1) {
      current().fail("no-speech");
      current().end();
      timers.advance(RESTART_DELAY_MS);
    }
    expect(FakeRecognition.made).toHaveLength(MAX_RESTARTS + 1);
    expect(listening).toEqual([true, false]);
    expect(errors.at(-1)).toMatch(/No speech heard/);
  });

  it("does not restart after an error that would only repeat", () => {
    const { session, listening, errors, timers, current } = setup();
    session.start();
    current().fail("not-allowed");
    current().end();
    timers.advance(RESTART_DELAY_MS);
    expect(FakeRecognition.made).toHaveLength(1);
    expect(listening).toEqual([true, false]);
    expect(errors.at(-1)).toMatch(/Microphone permission/);
  });

  it("keeps the last words heard when the service stops without a final result", () => {
    const { session, texts, current } = setup();
    session.start();
    current().hear(["I need help", false]);
    current().end();
    expect(texts).toEqual([
      ["I need help", false],
      ["I need help", true],
    ]);
  });

  it("does not send half a sentence after a network error (it stays in the box)", () => {
    const { session, texts, errors, current } = setup();
    session.start();
    current().hear(["I need", false]);
    current().fail("network");
    current().end();
    expect(texts).toEqual([["I need", false]]);
    expect(errors.at(-1)).toMatch(/internet/);
  });

  it("stop: what was heard becomes the final text", () => {
    const { session, texts, listening, current } = setup();
    session.start();
    current().hear(["thank you", false]);
    session.stop();
    expect(current().stopped).toBe(true);
    current().end();
    expect(texts.at(-1)).toEqual(["Thank you", true]);
    expect(listening).toEqual([true, false]);
  });

  it("stop while waiting to restart: no restart", () => {
    const { session, listening, timers, current } = setup();
    session.start();
    current().fail("no-speech");
    current().end();
    session.stop();
    timers.advance(RESTART_DELAY_MS);
    expect(FakeRecognition.made).toHaveLength(1);
    expect(listening).toEqual([true, false]);
  });

  it("never sends an empty final text", () => {
    const { session, texts, current } = setup();
    session.start();
    current().hear(["um", true]);
    current().end();
    expect(texts).toEqual([]);
  });

  it("retries when the service refuses to start", () => {
    const { session, timers, current } = setup();
    FakeRecognition.failStart = 1;
    session.start();
    timers.advance(RESTART_DELAY_MS);
    expect(FakeRecognition.made).toHaveLength(2);
    expect(current().started).toBe(true);
  });

  it("ignores an older recognition and reports nothing after dispose", () => {
    const { session, texts, listening, current } = setup();
    session.start();
    const first = current();
    session.dispose();
    expect(first.aborted).toBe(true);
    first.hear(["late words", true]);
    first.end();
    expect(texts).toEqual([]);
    expect(listening).toEqual([true]);
    session.start(); // a closed page does not start again
    expect(FakeRecognition.made).toHaveLength(1);
  });

  it("a second press starts a fresh sentence", () => {
    const { session, texts, current } = setup();
    session.start();
    current().hear(["yes", true]);
    current().end();
    session.start();
    current().hear(["yes", true]);
    current().end();
    expect(texts).toEqual([
      ["Yes", true],
      ["Yes", true],
    ]);
  });
});
