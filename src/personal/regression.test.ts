/**
 * Regression test on the owner's own recordings: the live configuration (evaluateLive) must not get
 * worse than the saved baseline. Off unless SIGNBRIDGE_PERSONAL_BACKUP points at a backup file; the
 * backup and its baseline stay outside the project (scripts/personal-baseline.mjs). Save a baseline with
 *   npm run personal:eval -- <backup.signbridge> --save-baseline
 */
import * as tf from "@tensorflow/tfjs-core";
import { describe, expect, it } from "vitest";
import { personalBackupPath, readBackupBlob, readBaseline } from "../../scripts/personal-baseline.mjs";
import { deserializeClassifier } from "../recognition/model";
import { decodeBackup } from "../storage/backup";
import { baselineOf, evaluateLive, regressions, type Scorecard } from "./evaluate";

const backup = personalBackupPath();

describe.skipIf(!backup)("personal regression (SIGNBRIDGE_PERSONAL_BACKUP)", () => {
  it("does no worse on your recordings than the saved baseline", async () => {
    const file = backup as string;
    const baseline = await readBaseline(file);
    expect(baseline, "no baseline yet: run npm run personal:eval -- <backup> --save-baseline").not.toBeNull();
    await tf.setBackend("cpu");
    await tf.ready();
    const content = await decodeBackup(await readBackupBlob(file));
    const stored = content.models.find((m) => m.id === "sign-classifier");
    const classifier = stored ? await deserializeClassifier(stored.meta, stored.data) : null;
    const card = await evaluateLive(content, classifier);
    classifier?.model.dispose();
    expect(regressions(card, baseline!)).toEqual([]);
  }, 30 * 60_000);
});

describe("baseline comparison", () => {
  const metrics = (tested: number, correct: number, unsure: number) => ({ tested, correct, unsure, wrong: tested - correct - unsure, accuracy: 0, topGuessAccuracy: 0, macroF1: 0, perClass: [], confusion: { rows: [], columns: [], counts: [] } });
  const card = (ownRight: number, ownWrong: number, outsideShown: number, ownOutsideShown = 0): Scorecard => ({
    own: metrics(100, ownRight, 100 - ownRight - ownWrong),
    ownNetworkVoted: null,
    dataset: metrics(50, 30, 10),
    overall: metrics(150, 0, 0),
    outside: { tested: 300, shown: outsideShown, rate: outsideShown / 300 },
    ownOutside: { tested: 16, shown: ownOutsideShown, rate: ownOutsideShown / 16 },
    ownShownAsStarterOnly: 0,
    medianMs: 0,
  });
  const baseline = baselineOf(card(90, 1, 10), "backup.signbridge", "personal-first", 1);

  it("passes when nothing got worse", () => {
    expect(regressions(card(90, 1, 10), baseline)).toEqual([]);
    expect(regressions(card(89, 1, 13), baseline)).toEqual([]); // within the allowance
  });

  it("names what got worse", () => {
    expect(regressions(card(88, 1, 10), baseline)).toHaveLength(1);
    expect(regressions(card(90, 2, 10), baseline)[0]).toContain("shown wrong");
    expect(regressions(card(90, 1, 14), baseline)[0]).toContain("outside the vocabulary");
    expect(regressions(card(90, 1, 10, 1), baseline)[0]).toContain("other signs");
  });
});
