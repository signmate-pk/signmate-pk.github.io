/**
 * File access for the personal regression test (src/personal/regression.test.ts) and
 * `npm run personal:eval -- <backup> --save-baseline`. The backup and its baseline stay OUTSIDE the
 * project: the baseline is <backup folder>/reports/baseline-<backup name>.json.
 *
 *   SIGNBRIDGE_PERSONAL_BACKUP=<path to .signbridge>   turns the regression test on (off by default)
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export function personalBackupPath() {
  return process.env.SIGNBRIDGE_PERSONAL_BACKUP || null;
}

export function baselinePath(backup) {
  return path.join(path.dirname(path.resolve(backup)), "reports", `baseline-${path.basename(backup, path.extname(backup))}.json`);
}

export async function readBackupBlob(backup) {
  return new Blob([await readFile(backup)]);
}

export async function readBaseline(backup) {
  try {
    return JSON.parse(await readFile(baselinePath(backup), "utf8"));
  } catch {
    return null;
  }
}

export async function writeBaseline(backup, baseline) {
  const target = baselinePath(backup);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(baseline, null, 1)}\n`);
  return target;
}
