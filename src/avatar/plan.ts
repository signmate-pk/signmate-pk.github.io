/**
 * Plan → playable timeline. Each sign uses its best recording; a sign with no recording is
 * fingerspelled instead; a letter with no recording becomes a card showing the letter, so nothing is
 * ever invented — only real recorded movement is played.
 */
import { spellInstead, type Lexicon, type PlanItem } from "../language/tokenizer";
import { library } from "../storage/useLibrary";
import { bestSample, motionFromSample, type Motion } from "./motion";
import { makeClip, Timeline, type Clip } from "./timeline";

export interface ResolvedItem {
  item: PlanItem;
  status: "sign" | "spelled";
  /** Letters of a fingerspelled word that have no recording (shown as cards). */
  missingLetters: string[];
}

export interface ResolvedPlan {
  items: ResolvedItem[];
  timeline: Timeline;
}

/** Which words have at least one recording (for tokenize's hasSign: phrases without one are split). */
export function hasRecording(words: readonly { id: string; samplesCount: number }[]): (wordId: string) => boolean {
  const recorded = new Set(words.filter((word) => word.samplesCount > 0).map((word) => word.id));
  return (wordId) => recorded.has(wordId);
}

/** One cached motion per word, refreshed when that word's samples change. */
const cache = new Map<string, { key: string; motion: Motion | null }>();

async function motionFor(wordId: string): Promise<Motion | null> {
  const word = library.getWord(wordId);
  if (!word || word.samplesCount === 0) return null;
  const key = `${word.samplesCount}:${word.updatedAt}`;
  const cached = cache.get(wordId);
  if (cached?.key === key) return cached.motion;
  const sample = bestSample(await library.listSamples(wordId));
  const motion = sample ? motionFromSample(sample) : null;
  cache.set(wordId, { key, motion });
  return motion;
}

export async function resolvePlan(plan: readonly PlanItem[], lexicon: Lexicon): Promise<ResolvedPlan> {
  const items: ResolvedItem[] = [];
  const clips: Clip[] = [];
  for (const original of plan) {
    let item = original;
    if (item.kind === "sign") {
      const motion = await motionFor(item.wordId);
      if (motion && motion.frames.length > 0) {
        clips.push(makeClip(motion, items.length, null, item.label));
        items.push({ item, status: "sign", missingLetters: [] });
        continue;
      }
      item = spellInstead(item, lexicon);
    }
    if (item.kind === "spell" && item.letters.length > 0) {
      const index = items.length;
      const missing = new Set<string>();
      for (const [letterIndex, letter] of item.letters.entries()) {
        const motion = letter.wordId ? await motionFor(letter.wordId) : null;
        if (!motion) missing.add(letter.char);
        clips.push(makeClip(motion, index, letterIndex, letter.char));
      }
      items.push({ item, status: "spelled", missingLetters: [...missing] });
    }
  }
  return { items, timeline: new Timeline(clips) };
}
