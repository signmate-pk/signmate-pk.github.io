/**
 * Pure helpers for scripts/build-starter.mjs (the starter library that ships with the app).
 */

/**
 * The shipped model's file meta. `trainedSampleIds` lists the shipped recordings, all of which the
 * network trained on, so the app's Accuracy Test and Retrain treat only the user's own recordings as
 * unseen. `networkWeight` (optional) replaces the weight chosen by the single fold that trained the
 * model, e.g. with the weight that did best on every fold's validation signers.
 */
export function starterModelMeta(meta: Record<string, unknown>, starterVersion: number, sampleIds: readonly string[], networkWeight: number | null = null): Record<string, unknown> {
  if (networkWeight !== null && !(Number.isFinite(networkWeight) && networkWeight >= 0 && networkWeight <= 1)) {
    throw new Error(`The network weight must be between 0 and 1 (got ${networkWeight}).`);
  }
  const out: Record<string, unknown> = { ...meta, starter: starterVersion, trainedSampleIds: [...sampleIds] };
  if (networkWeight !== null) {
    out.networkWeight = networkWeight;
    out.networkWeightFrom = "pooled validation signers of every fold (build-starter --network-weight)";
    // The fold's own rule and test result belong to its own weight: they no longer describe this model.
    delete out.rule;
    delete out.heldOutTest;
  }
  return out;
}

interface PooledOutcome {
  correct: number;
  wrong: number;
  positives: number;
}

interface PooledLike {
  reports: string[];
  rule: { threshold: number; minAgreement: number };
  groups: Record<string, { top: { tested: number; top1: number; top3: number }; atRule: PooledOutcome }>;
  negatives: { negatives: number; falsePositiveRate: number };
  negativesBySource?: Record<string, { negatives: number; falsePositiveRate: number }>;
  personal?: { shots: number; datasetFactor: number; top: { tested: number; top1: number }; atRule: PooledOutcome; outsideShown: number }[] | null;
}

const round = (x: number) => +x.toFixed(3);

/**
 * What the manifest says about accuracy on new people: the pooled signer folds (training/pool.ts).
 * With `datasetFactor` (the app's), also the own-recordings simulation at that factor.
 */
export function measuredSummary(pooled: PooledLike, datasetFactor: number | null = null) {
  if (!Array.isArray(pooled.reports) || !pooled.rule || !pooled.groups || !pooled.negatives) throw new Error("Not a pooled report (npm run train:pool).");
  const groups: Record<string, { signs: number; top1: number; top3: number; rightAtRule: number; wrongAtRule: number }> = {};
  for (const [name, g] of Object.entries(pooled.groups)) {
    const n = Math.max(1, g.atRule.positives);
    groups[name] = { signs: g.top.tested, top1: round(g.top.top1), top3: round(g.top.top3), rightAtRule: round(g.atRule.correct / n), wrongAtRule: round(g.atRule.wrong / n) };
  }
  const bySource = Object.fromEntries(Object.entries(pooled.negativesBySource ?? {}).map(([source, r]) => [source, { signs: r.negatives, shownAsWord: round(r.falsePositiveRate) }]));
  const own = (pooled.personal ?? [])
    .filter((row) => row.datasetFactor === datasetFactor)
    .map((row) => {
      const n = Math.max(1, row.atRule.positives);
      return { ownRecordings: row.shots, signs: row.top.tested, top1: round(row.top.top1), rightAtRule: round(row.atRule.correct / n), wrongAtRule: round(row.atRule.wrong / n), outsideShown: round(row.outsideShown) };
    });
  return {
    method: "signer folds: each fold's test signers were never trained on; the rule was chosen on the validation signers",
    folds: pooled.reports,
    rule: { threshold: pooled.rule.threshold, minAgreement: pooled.rule.minAgreement },
    ...groups,
    outsideSigns: { signs: pooled.negatives.negatives, shownAsWord: round(pooled.negatives.falsePositiveRate), ...(Object.keys(bySource).length ? { bySource } : {}) },
    ...(own.length ? { withOwnRecordings: { method: "simulated on the test signers: their first recordings of each word added as own templates, their later ones tested", datasetFactor, rows: own } } : {}),
  };
}
