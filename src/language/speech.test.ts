import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chunkDeadlineMs, MAX_CHUNK, speak, speechChunks, START_TIMEOUT_MS } from "./speech";

class FakeUtterance {
  voice: unknown = null;
  lang = "";
  rate = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(readonly text: string) {}
}

/** A speechSynthesis stand-in: the test decides when each utterance starts and ends. */
class FakeSynth {
  queue: FakeUtterance[] = [];
  spoken: string[] = [];
  speaking = false;
  speak(utterance: FakeUtterance): void {
    this.queue.push(utterance);
    this.spoken.push(utterance.text);
  }
  cancel(): void {
    const dropped = this.queue;
    this.queue = [];
    this.speaking = false;
    for (const u of dropped) u.onerror?.({ error: "canceled" });
  }
  getVoices(): unknown[] {
    return [];
  }
  /** The first queued utterance starts and finishes. */
  finishFirst(): void {
    const u = this.queue.shift();
    u?.onstart?.();
    u?.onend?.();
  }
}

describe("speech chunks", () => {
  it("speaks sentence by sentence", () => {
    expect(speechChunks("Hello.  I need help!   Where is the bathroom?")).toEqual(["Hello.", "I need help!", "Where is the bathroom?"]);
    expect(speechChunks("thank you")).toEqual(["thank you"]);
    expect(speechChunks("   ")).toEqual([]);
  });

  it("splits a long sentence at a comma or a space, never above the limit", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}${i % 9 === 8 ? "," : ""}`).join(" ");
    const chunks = speechChunks(long);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK);
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe(long);
    expect(speechChunks("x".repeat(400))).toEqual(["x".repeat(180), "x".repeat(180), "x".repeat(40)]);
  });

  it("gives slow voices time before the watchdog moves on", () => {
    expect(chunkDeadlineMs("a".repeat(160), 1)).toBeGreaterThan(20_000);
    expect(chunkDeadlineMs("a".repeat(160), 2)).toBeLessThan(chunkDeadlineMs("a".repeat(160), 1));
  });
});

describe("speak", () => {
  let synth: FakeSynth;

  beforeEach(() => {
    vi.useFakeTimers();
    synth = new FakeSynth();
    vi.stubGlobal("window", { speechSynthesis: synth, setTimeout, clearTimeout });
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("queues the chunks one after the other", () => {
    expect(speak("Hello. I need help.", { voiceUri: null, rate: 1 })).toBe(true);
    expect(synth.spoken).toEqual(["Hello."]);
    synth.finishFirst();
    expect(synth.spoken).toEqual(["Hello.", "I need help."]);
    synth.finishFirst();
    expect(synth.spoken).toHaveLength(2);
  });

  it("replaces what is being said", () => {
    speak("First sentence. Second sentence.", { voiceUri: null, rate: 1 });
    speak("New.", { voiceUri: null, rate: 1 });
    synth.finishFirst();
    // The old second sentence never comes.
    expect(synth.spoken).toEqual(["First sentence.", "New."]);
  });

  it("clears a stuck queue and retries once when speech never starts", () => {
    speak("Hello. Bye.", { voiceUri: null, rate: 1 });
    vi.advanceTimersByTime(START_TIMEOUT_MS + 10);
    expect(synth.spoken).toEqual(["Hello.", "Hello."]);
    vi.advanceTimersByTime(START_TIMEOUT_MS + 10);
    // Second failure: skip to the next chunk instead of retrying forever.
    expect(synth.spoken).toEqual(["Hello.", "Hello.", "Bye."]);
  });

  it("does not retry speech that is playing without a start event", () => {
    speak("Hello.", { voiceUri: null, rate: 1 });
    synth.speaking = true;
    vi.advanceTimersByTime(START_TIMEOUT_MS + 10);
    expect(synth.spoken).toEqual(["Hello."]);
  });

  it("moves on when a chunk never reports its end", () => {
    speak("One. Two.", { voiceUri: null, rate: 1 });
    synth.queue[0].onstart?.();
    vi.advanceTimersByTime(chunkDeadlineMs("One.", 1) + 10);
    expect(synth.spoken).toEqual(["One.", "Two."]);
  });

  it("says nothing for empty text", () => {
    expect(speak("  ", { voiceUri: null, rate: 1 })).toBe(false);
    expect(synth.spoken).toEqual([]);
  });
});
