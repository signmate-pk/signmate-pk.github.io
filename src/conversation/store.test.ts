import { describe, expect, it, vi } from "vitest";
import { ConversationStore, MAX_MESSAGES } from "./store";

describe("ConversationStore", () => {
  it("keeps both sides in order and finds the latest from each", () => {
    const store = new ConversationStore();
    store.add({ from: "signer", text: "Hello.", gloss: "HELLO", at: 1 });
    store.add({ from: "speaker", text: "Hi, how are you?", at: 2 });
    store.add({ from: "signer", text: "I am fine.", gloss: "ME FINE", at: 3 });
    expect(store.getSnapshot().map((m) => m.from)).toEqual(["signer", "speaker", "signer"]);
    expect(store.lastFrom("signer")?.text).toBe("I am fine.");
    expect(store.lastFrom("speaker")?.text).toBe("Hi, how are you?");
    expect(new Set(store.getSnapshot().map((m) => m.id)).size).toBe(3);
  });

  it("keeps only the latest messages when left running all day", () => {
    const store = new ConversationStore();
    for (let i = 0; i < MAX_MESSAGES + 10; i += 1) store.add({ from: i % 2 ? "signer" : "speaker", text: `message ${i}` });
    expect(store.getSnapshot()).toHaveLength(MAX_MESSAGES);
    expect(store.getSnapshot()[0].text).toBe("message 10");
  });

  it("ignores empty messages and trims text", () => {
    const store = new ConversationStore();
    expect(store.add({ from: "speaker", text: "   " })).toBeNull();
    expect(store.add({ from: "speaker", text: "  Yes  " })?.text).toBe("Yes");
    expect(store.getSnapshot()).toHaveLength(1);
  });

  it("notifies subscribers with a new snapshot and clears", () => {
    const store = new ConversationStore();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    const before = store.getSnapshot();
    store.add({ from: "speaker", text: "Thank you" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).not.toBe(before);
    store.clear();
    expect(store.getSnapshot()).toHaveLength(0);
    expect(store.lastFrom("speaker")).toBeNull();
    store.clear(); // nothing to clear: no extra notification
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    store.add({ from: "signer", text: "Bye" });
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
