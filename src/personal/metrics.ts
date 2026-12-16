/**
 * Classification metrics for the personal evaluation: per-word precision / recall / F1, macro-F1 and a
 * confusion matrix with a "?" column (the app shows "?" when it is not sure). Pure functions.
 *
 *   recall(word)    = shown right / times the word was signed
 *   precision(word) = shown right / times the word was shown (for any sign)
 * A "?" is neither right nor wrong: it lowers recall but never precision.
 */

export const UNSURE = "?";

export interface Prediction {
  truth: string;
  /** The word the app would show, or null for "?". */
  predicted: string | null;
  /** Its best guess, even below the threshold. */
  best: string | null;
}

export interface ClassMetrics {
  wordId: string;
  /** Times this word was signed (tested). */
  support: number;
  correct: number;
  unsure: number;
  /** Signed as this word, shown as another. */
  wrong: number;
  /** Times this word was shown, for any sign. */
  shown: number;
  precision: number;
  recall: number;
  f1: number;
  /** Best guess right, ignoring the threshold. */
  topGuess: number;
}

export interface ConfusionMatrix {
  /** Row labels: the words signed. */
  rows: string[];
  /** Column labels: every word shown, then "?". */
  columns: string[];
  counts: number[][];
}

export interface MetricsReport {
  tested: number;
  correct: number;
  unsure: number;
  wrong: number;
  /** Shown right / tested. */
  accuracy: number;
  /** Best guess right / tested (top-1, ignoring the threshold). */
  topGuessAccuracy: number;
  /** Mean F1 over the words that were signed. */
  macroF1: number;
  perClass: ClassMetrics[];
  confusion: ConfusionMatrix;
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);

export function metricsOf(predictions: readonly Prediction[]): MetricsReport {
  const rows = [...new Set(predictions.map((p) => p.truth))].sort();
  const shownWords = [...new Set(predictions.map((p) => p.predicted).filter((w): w is string => w !== null))];
  const columns = [...rows, ...shownWords.filter((w) => !rows.includes(w)).sort(), UNSURE];
  const rowIndex = new Map(rows.map((w, i) => [w, i]));
  const columnIndex = new Map(columns.map((w, i) => [w, i]));
  const counts = rows.map(() => columns.map(() => 0));
  for (const p of predictions) counts[rowIndex.get(p.truth) as number][columnIndex.get(p.predicted ?? UNSURE) as number] += 1;

  const perClass = rows.map((wordId): ClassMetrics => {
    const own = predictions.filter((p) => p.truth === wordId);
    const correct = own.filter((p) => p.predicted === wordId).length;
    const unsure = own.filter((p) => p.predicted === null).length;
    const shown = predictions.filter((p) => p.predicted === wordId).length;
    const precision = ratio(correct, shown);
    const recall = ratio(correct, own.length);
    return {
      wordId,
      support: own.length,
      correct,
      unsure,
      wrong: own.length - correct - unsure,
      shown,
      precision,
      recall,
      f1: precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0,
      topGuess: ratio(own.filter((p) => p.best === wordId).length, own.length),
    };
  });
  const correct = predictions.filter((p) => p.predicted === p.truth).length;
  const unsure = predictions.filter((p) => p.predicted === null).length;
  return {
    tested: predictions.length,
    correct,
    unsure,
    wrong: predictions.length - correct - unsure,
    accuracy: ratio(correct, predictions.length),
    topGuessAccuracy: ratio(predictions.filter((p) => p.best === p.truth).length, predictions.length),
    macroF1: ratio(
      perClass.reduce((sum, c) => sum + c.f1, 0),
      perClass.length,
    ),
    perClass,
    confusion: { rows, columns, counts },
  };
}

const pct = (value: number) => `${(100 * value).toFixed(1)}%`;

/** Per-word table, weakest F1 first (Markdown). */
export function classTableMarkdown(report: MetricsReport): string {
  const lines = ["| word | signed | right | ? | wrong | shown | precision | recall | F1 | best guess right |", "|---|---|---|---|---|---|---|---|---|---|"];
  const sorted = [...report.perClass].sort((a, b) => a.f1 - b.f1 || a.wordId.localeCompare(b.wordId));
  for (const c of sorted) {
    lines.push(`| ${c.wordId} | ${c.support} | ${c.correct} | ${c.unsure} | ${c.wrong} | ${c.shown} | ${pct(c.precision)} | ${pct(c.recall)} | ${pct(c.f1)} | ${pct(c.topGuess)} |`);
  }
  return lines.join("\n");
}

/** The confusion matrix as Markdown: only words that were signed or shown, zeros left blank. */
export function confusionMarkdown(report: MetricsReport): string {
  const { rows, columns, counts } = report.confusion;
  const lines = [`| signed \\ shown | ${columns.join(" | ")} |`, `|---|${columns.map(() => "---").join("|")}|`];
  rows.forEach((row, i) => lines.push(`| **${row}** | ${counts[i].map((n) => (n === 0 ? "" : String(n))).join(" | ")} |`));
  return lines.join("\n");
}

/** The confusion matrix as CSV (spreadsheets). */
export function confusionCsv(report: MetricsReport): string {
  const { rows, columns, counts } = report.confusion;
  return [["signed/shown", ...columns].join(","), ...rows.map((row, i) => [row, ...counts[i]].join(","))].join("\n");
}
