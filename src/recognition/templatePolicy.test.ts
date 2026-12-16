import { describe, expect, it } from "vitest";
import { DATASET_TEMPLATE_FACTOR, PERSONAL_PRIORITY_FACTOR } from "../datasets/origin";
import type { Sequence } from "../features/sequence";
import { OWN_SAMPLE_REPEATS } from "../datasets/origin";
import { retrainExamples, type RetrainRecord } from "./retrain";
import { networkVotes, networkWords, personalOnly, planTemplates } from "./templatePolicy";

const rec = (id: string, wordId = "hello", createdAt = 1): RetrainRecord => ({ id, wordId, createdAt });
const ids = (plan: { record: { id: string } }[]) => plan.map((p) => p.record.id);

describe("template policy", () => {
  const three = [rec("u1"), rec("u2"), rec("u3"), rec("asl-signs-a"), rec("mendeley-b")];
  const two = [rec("u1"), rec("u2"), rec("asl-signs-a")];

  it("weighted: keeps every recording, dataset ones weigh less", () => {
    const plan = planTemplates(three, "weighted");
    expect(ids(plan)).toEqual(["u1", "u2", "u3", "asl-signs-a", "mendeley-b"]);
    expect(plan.map((p) => p.factor)).toEqual([1, 1, 1, PERSONAL_PRIORITY_FACTOR, PERSONAL_PRIORITY_FACTOR]);
  });

  it("personal-first: a word with 3+ own recordings is matched by those only", () => {
    expect(ids(planTemplates(three, "personal-first"))).toEqual(["u1", "u2", "u3"]);
    expect(personalOnly(3, "personal-first")).toBe(true);
    expect(personalOnly(3, "weighted")).toBe(false);
  });

  it("personal-first: fewer own recordings keep the dataset ones (weighted)", () => {
    const plan = planTemplates(two, "personal-first");
    expect(ids(plan)).toEqual(["u1", "u2", "asl-signs-a"]);
    expect(plan[2].factor).toBe(DATASET_TEMPLATE_FACTOR);
    expect(ids(planTemplates([rec("asl-signs-a"), rec("asl-signs-b")], "personal-first"))).toEqual(["asl-signs-a", "asl-signs-b"]);
  });

  it("keeps the starter network out of words matched by the user's own recordings", () => {
    const starter = { starter: 2 };
    const own = { starter: null };
    expect(networkVotes(starter, 3, "personal-first")).toBe(false);
    expect(networkVotes(starter, 2, "personal-first")).toBe(true);
    expect(networkVotes(starter, 3, "weighted")).toBe(true);
    expect(networkVotes(own, 10, "personal-first")).toBe(true);
    expect(networkVotes(null, 0, "personal-first")).toBe(false);
    const votes = networkWords(new Map([["hello", three], ["thanks", [rec("asl-signs-c")]]]), starter, "personal-first");
    expect([votes("hello"), votes("thanks"), votes("unknown")]).toEqual([false, true, true]);
  });
});

describe("retraining modes", () => {
  const none = (): Sequence => ({ frames: new Float32Array(0), frameCount: 0, width: 1, height: 1 });
  const byWord = new Map([
    ["hello", [rec("u1", "hello", 1), rec("u2", "hello", 2), rec("u3", "hello", 3), rec("u4", "hello", 4), rec("asl-signs-a", "hello", 9)]],
    ["thanks", [rec("asl-signs-b", "thanks"), rec("asl-signs-c", "thanks"), rec("asl-signs-d", "thanks")]],
    ["water", [rec("w1", "water"), rec("asl-signs-e", "water"), rec("asl-signs-f", "water")]],
  ]);
  const count = (examples: { sampleId?: string }[], id: string) => examples.filter((e) => e.sampleId === id).length;

  it("personal: trains a word with 3+ own recordings on those alone, once each", () => {
    const examples = retrainExamples(byWord, 3, none, { mode: "personal" });
    expect(count(examples, "asl-signs-a")).toBe(0);
    expect(count(examples, "u1")).toBe(1);
    expect(examples.filter((e) => e.validation).map((e) => e.sampleId)).toEqual(["u4"]);
    // starter-only and few-own words keep their dataset recordings; own ones still repeat
    expect(count(examples, "asl-signs-b")).toBe(1);
    expect(count(examples, "w1")).toBe(OWN_SAMPLE_REPEATS);
  });

  it("all: the behaviour up to now", () => {
    const examples = retrainExamples(byWord, 3, none);
    expect(count(examples, "asl-signs-a")).toBe(1);
    expect(count(examples, "u1")).toBe(OWN_SAMPLE_REPEATS);
  });

  it("takes a custom hold-out", () => {
    const examples = retrainExamples(byWord, 3, none, { mode: "personal", holdOut: (w, own) => (w === "hello" ? own.slice(0, 2) : []) });
    expect(examples.filter((e) => e.validation).map((e) => e.sampleId)).toEqual(["u1", "u2"]);
  });
});
