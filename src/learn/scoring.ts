/**
 * Learn mode scoring: an attempt gets 0–3 stars from how closely it matches the recordings of the target
 * word (DTW closeness) and whether the recognizer would have read it as that word. Pure (unit-tested).
 */

export type Stars = 0 | 1 | 2 | 3;

export interface Attempt {
  stars: Stars;
  closeness: number;
  /** The word the attempt was recognized as, when that is a different word. */
  lookedLike: string | null;
  message: string;
}

export function rateAttempt(targetId: string, closeness: number, ranked: readonly { wordId: string; score: number }[]): Attempt {
  const top = ranked[0]?.wordId ?? null;
  const recognized = top === targetId;
  let stars: Stars = 0;
  if (recognized && closeness >= 0.8) stars = 3;
  else if (closeness >= 0.55 || (recognized && closeness >= 0.4)) stars = 2;
  else if (closeness >= 0.3 || recognized) stars = 1;
  const messages: Record<Stars, string> = {
    3: "Perfect!",
    2: "Great, almost exactly right.",
    1: "Good try. Watch the avatar once more.",
    0: "Not quite. Watch the avatar closely and try again.",
  };
  return { stars, closeness, lookedLike: !recognized && top ? top : null, message: messages[stars] };
}

export interface SessionSnapshot {
  attempts: number;
  totalStars: number;
  streak: number;
  bestStreak: number;
  /** Words signed with 2+ stars at least once. */
  learned: number;
}

/** Stars, streaks (consecutive attempts with 2+ stars) and learned words for one visitor's session. */
export class LearnSession {
  private attempts = 0;
  private totalStars = 0;
  private streak = 0;
  private bestStreak = 0;
  private readonly learned = new Set<string>();

  record(wordId: string, stars: Stars): SessionSnapshot {
    this.attempts += 1;
    this.totalStars += stars;
    if (stars >= 2) {
      this.streak += 1;
      this.learned.add(wordId);
    } else {
      this.streak = 0;
    }
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    return this.snapshot();
  }

  reset(): SessionSnapshot {
    this.attempts = 0;
    this.totalStars = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.learned.clear();
    return this.snapshot();
  }

  snapshot(): SessionSnapshot {
    return {
      attempts: this.attempts,
      totalStars: this.totalStars,
      streak: this.streak,
      bestStreak: this.bestStreak,
      learned: this.learned.size,
    };
  }
}

/** The current visitor's Learn session (kiosk mode resets it for the next visitor). */
export const learnSession = new LearnSession();

/** A shuffled deck of word ids (Fisher–Yates with the given random source). */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const deck = [...items];
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
