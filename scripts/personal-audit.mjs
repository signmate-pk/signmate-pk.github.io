/**
 * npm run personal:audit -- <backup.signbridge> [--out <folder>]
 *
 * Read-only audit of the owner's library (src/personal/audit.ts): own vs starter recordings per
 * recognized word, sessions, quality, frame rate, and what the stored network was trained on.
 * Writes audit-<time>.json next to the backup (never inside the project).
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { argument, readBackupFile, reportsFolder, stamp, startLoader } from "./personal-common.mjs";

const file = process.argv[2];
if (!file || file.startsWith("--")) {
  console.error("Usage: npm run personal:audit -- <backup.signbridge> [--out <folder>]");
  process.exit(2);
}
const loader = await startLoader();
try {
  const content = await readBackupFile(loader.load, file);
  const { auditLibrary } = await loader.load("/src/personal/audit.ts");
  const audit = auditLibrary(content);
  const out = await reportsFolder(file, argument("--out"));

  console.log(`Backup of ${new Date(audit.createdAt).toLocaleString()}: ${audit.words.length} recognized words with recordings.`);
  console.log(`  your recordings: ${audit.ownRecordings}; starter (dataset) recordings: ${audit.datasetRecordings}`);
  console.log(`  words matched by your recordings first (3+): ${audit.personalWords.length}`);
  console.log(`  words with 1-2 of yours: ${audit.fewOwnWords.length}; starter-only words: ${audit.starterOnlyWords.length}`);
  console.log("\n  word             yours  starter  sessions  two-handed");
  for (const w of audit.words) {
    console.log(`  ${w.wordId.padEnd(16)} ${String(w.own).padStart(5)} ${String(w.dataset).padStart(8)} ${String(w.sessions).padStart(9)} ${String(w.twoHanded).padStart(11)}`);
  }
  console.log(`\n  sessions: ${audit.sessions.length}; frames per second ${audit.fps ? `median ${audit.fps.median.toFixed(1)} (${audit.fps.min.toFixed(1)}-${audit.fps.max.toFixed(1)})` : "-"}`);
  console.log(`  camera sizes: ${JSON.stringify(audit.cameraSizes)}; grades: ${JSON.stringify(audit.grades)}; one-handed signs: right ${audit.dominantHand.right}, left ${audit.dominantHand.left}`);
  for (const m of audit.models) {
    console.log(`  network "${m.id}": ${m.classes} words, trained on ${m.trainedOnOwn ?? "?"} of yours and ${m.trainedOnDataset ?? "?"} dataset recordings${m.starter !== null ? ` (starter v${m.starter})` : ""}`);
  }
  if (audit.warnings.length) console.log(`\nWarnings:\n  - ${audit.warnings.join("\n  - ")}`);
  const target = path.join(out, `audit-${stamp()}.json`);
  await writeFile(target, `${JSON.stringify(audit, null, 1)}\n`);
  console.log(`\nWritten: ${target}`);
} finally {
  await loader.close();
}
