/**
 * Numbers shown on the Home page and the printable poster. Every one is measured or sourced:
 *  - results: docs/FINAL-REPORT.md, "Update 2026-12-06: 50 everyday words" (people the app never saw,
 *    50 active words, shipped network, default threshold 0.75) and section 4 (speed);
 *  - the problem: WHO fact sheet "Deafness and hearing loss", 3 March 2026.
 * Change them only together with a new measurement or source.
 */

export interface Fact {
  value: string;
  label: string;
  detail?: string;
}

export const WHO_SOURCE = {
  title: "World Health Organization, “Deafness and hearing loss” fact sheet (3 March 2026)",
  url: "https://www.who.int/news-room/fact-sheets/detail/deafness-and-hearing-loss",
};

export const PROBLEM_FACTS: readonly Fact[] = [
  { value: "430 million", label: "people worldwide have disabling hearing loss that needs care" },
  { value: "Nearly 80%", label: "of them live in low- and middle-income countries, like Pakistan" },
  { value: "1 in 10", label: "people are expected to have disabling hearing loss by 2050" },
];

export const RESULTS: readonly Fact[] = [
  { value: "77.2%", label: "first guess right", detail: "on people it never saw during training (50 everyday words)" },
  { value: "86.8%", label: "right word in its top 3", detail: "same test, same people" },
  { value: "99%", label: "of its sure answers are right", detail: "it is sure of 29% of signs (28.7% right, 0.3% wrong); for the rest it shows its best guess" },
  { value: "≈ 43 ms", label: "for the AI's full decision", detail: "once a sign has ended, on the development laptop" },
];

export const RESULTS_LIMITS =
  "For people it has never seen, SignMate is sure of about 3 in 10 signs and shows its less reliable best guess for the rest, and the 80% first-guess goal is not reached yet. Recording 3–5 of your own signs per word raises it (about 80% in our simulation).";

export const RESULTS_METHOD =
  "Measured on 6 December 2026 with recordings from the Kaggle “ASL Isolated Sign Recognition Rerun Set”, tested only on signers the network was never trained on. Full method in docs/FINAL-REPORT.md.";
