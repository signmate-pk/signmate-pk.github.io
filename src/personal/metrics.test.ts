import { describe, expect, it } from "vitest";
import { classTableMarkdown, confusionCsv, confusionMarkdown, metricsOf, UNSURE } from "./metrics";
import { SESSION_GAP_MS, sessionIndex, sessionsOf } from "./sessions";

describe("personal metrics", () => {
  const report = metricsOf([
    { truth: "hello", predicted: "hello", best: "hello" },
    { truth: "hello", predicted: "hello", best: "hello" },
    { truth: "hello", predicted: null, best: "hello" },
    { truth: "hello", predicted: "yes", best: "yes" },
    { truth: "yes", predicted: "yes", best: "yes" },
    { truth: "yes", predicted: null, best: "no" },
  ]);
  const hello = report.perClass.find((c) => c.wordId === "hello");
  const yes = report.perClass.find((c) => c.wordId === "yes");

  it("counts right, ? and wrong", () => {
    expect(report).toMatchObject({ tested: 6, correct: 3, unsure: 2, wrong: 1 });
    expect(report.accuracy).toBeCloseTo(0.5);
    expect(report.topGuessAccuracy).toBeCloseTo(4 / 6);
  });

  it("works out precision, recall and F1 per word; a ? lowers recall, never precision", () => {
    expect(hello).toMatchObject({ support: 4, correct: 2, unsure: 1, wrong: 1, shown: 2 });
    expect(hello?.precision).toBeCloseTo(1);
    expect(hello?.recall).toBeCloseTo(0.5);
    expect(hello?.f1).toBeCloseTo(2 / 3);
    // "yes" was shown twice, once right
    expect(yes?.precision).toBeCloseTo(0.5);
    expect(yes?.recall).toBeCloseTo(0.5);
    expect(report.macroF1).toBeCloseTo((2 / 3 + 0.5) / 2);
  });

  it("builds a confusion matrix with a ? column", () => {
    const { rows, columns, counts } = report.confusion;
    expect(rows).toEqual(["hello", "yes"]);
    expect(columns).toEqual(["hello", "yes", UNSURE]);
    expect(counts).toEqual([
      [2, 1, 1],
      [0, 1, 1],
    ]);
  });

  it("adds a column for a word that was shown but never signed", () => {
    const other = metricsOf([{ truth: "hello", predicted: "water", best: "water" }]);
    expect(other.confusion.columns).toEqual(["hello", "water", UNSURE]);
    expect(other.perClass.map((c) => c.wordId)).toEqual(["hello"]);
  });

  it("writes Markdown and CSV", () => {
    expect(classTableMarkdown(report).split("\n")[2]).toMatch(/^\| yes \|/); // weakest F1 first
    expect(confusionMarkdown(report)).toContain("| **hello** | 2 | 1 | 1 |");
    expect(confusionCsv(report).split("\n")).toEqual(["signed/shown,hello,yes,?", "hello,2,1,1", "yes,0,1,1"]);
  });

  it("handles an empty test", () => {
    expect(metricsOf([])).toMatchObject({ tested: 0, accuracy: 0, macroF1: 0 });
  });
});

describe("recording sessions", () => {
  it("starts a new session after a long gap", () => {
    const minute = 60_000;
    const later = 2 * minute + SESSION_GAP_MS + 1;
    const sessions = sessionsOf([later + minute, 0, minute, later, 2 * minute]);
    expect(sessions.map((s) => s.count)).toEqual([3, 2]);
    expect(sessions[0]).toMatchObject({ start: 0, end: 2 * minute });
    expect(sessionIndex(sessions, minute)).toBe(0);
    expect(sessionIndex(sessions, 2 * minute + SESSION_GAP_MS + 1)).toBe(1);
    expect(sessionIndex(sessions, -5)).toBe(-1);
  });
});
