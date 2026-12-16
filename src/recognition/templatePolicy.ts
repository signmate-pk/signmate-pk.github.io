/**
 * Which recordings of a word go into the few-shot matcher, and how much each one counts.
 * One function shared by the recognition worker and the personal evaluation (src/personal/evaluate.ts),
 * so what is measured on the owner's recordings is exactly what live recognition does.
 *
 *   weighted        every recording; a dataset recording's distance is multiplied by 1.15, or 1.5 once
 *                   the word has 3+ of the user's own (datasets/origin.ts). The behaviour up to 2026-12-09.
 *   personal-first  a word with PERSONAL_PRIORITY_MIN or more of the user's own recordings is matched by
 *                   those ONLY: its dataset recordings stay stored but are left out of matching. Words
 *                   with fewer own recordings keep the weighted rule (their dataset recordings are all
 *                   they have).
 */
import { DEFAULT_TEMPLATE_POLICY } from "../config/engine";
import { countPersonal, isDatasetSample, PERSONAL_PRIORITY_MIN, templateFactor } from "../datasets/origin";

export type TemplatePolicy = "weighted" | "personal-first";

/**
 * The policy live recognition and the Accuracy Test use (config/engine.ts). Measured on the owner's
 * recordings (2026-12-09, docs/PERSONAL-EVALUATION.md): with the starter network loaded, 118 of 123 of
 * their recordings were shown right under personal-first against 67 under weighted (0 wrong either way).
 */
export { DEFAULT_TEMPLATE_POLICY };

export interface PlannedTemplate<R> {
  record: R;
  /** Distance factor in the few-shot matcher (1 = the user's own). */
  factor: number;
}

/** True when a word with this many of the user's own recordings is matched by those alone. */
export function personalOnly(personalCount: number, policy: TemplatePolicy): boolean {
  return policy === "personal-first" && personalCount >= PERSONAL_PRIORITY_MIN;
}

/**
 * Whether the network may vote on a word. A starter network was trained on other people only: on the
 * owner's recordings it gave close to 0 % to 5 of the 22 words they recorded (bathroom, brother, like,
 * mother, pain: personal evaluation, 2026-12-09), and with its 0.65 share of the score those words fell
 * to "?". Under personal-first it stays out of words matched by the user's own recordings; a network
 * trained in the app (on the user's recordings) votes on every word.
 */
export function networkVotes(classifier: { starter: number | null } | null, personalCount: number, policy: TemplatePolicy): boolean {
  if (!classifier) return false;
  return classifier.starter === null || !personalOnly(personalCount, policy);
}

/** networkVotes for every word of a library, as RecognizerContext.networkFor wants it. */
export function networkWords<R extends { id: string }>(
  byWord: ReadonlyMap<string, readonly R[]>,
  classifier: { starter: number | null } | null,
  policy: TemplatePolicy = DEFAULT_TEMPLATE_POLICY,
): (wordId: string) => boolean {
  const counts = new Map([...byWord].map(([wordId, records]) => [wordId, countPersonal(records.map((record) => record.id))]));
  return (wordId) => networkVotes(classifier, counts.get(wordId) ?? 0, policy);
}

/** The recordings of ONE word that the few-shot matcher uses, with their distance factors. */
export function planTemplates<R extends { id: string }>(records: readonly R[], policy: TemplatePolicy = DEFAULT_TEMPLATE_POLICY): PlannedTemplate<R>[] {
  const personal = countPersonal(records.map((record) => record.id));
  const kept = personalOnly(personal, policy) ? records.filter((record) => !isDatasetSample(record.id)) : records;
  return kept.map((record) => ({ record, factor: templateFactor(record.id, personal) }));
}
