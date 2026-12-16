/**
 * Recording sessions: recordings made close together in time (same place, light and clothes). The
 * personal evaluation reports how many sessions each word was recorded in, because recordings from ONE
 * session test each other optimistically: a new day or room can do worse.
 */

/** A gap longer than this between two recordings starts a new session. */
export const SESSION_GAP_MS = 20 * 60 * 1000;

export interface Session {
  start: number;
  end: number;
  count: number;
}

/** Sessions of a set of recording times (any order). */
export function sessionsOf(times: readonly number[], gapMs = SESSION_GAP_MS): Session[] {
  const sessions: Session[] = [];
  for (const time of [...times].sort((a, b) => a - b)) {
    const last = sessions.at(-1);
    if (last && time - last.end <= gapMs) {
      last.end = time;
      last.count += 1;
    } else {
      sessions.push({ start: time, end: time, count: 1 });
    }
  }
  return sessions;
}

/** Index of the session a recording time belongs to (-1 if none). */
export function sessionIndex(sessions: readonly Session[], time: number): number {
  return sessions.findIndex((session) => time >= session.start && time <= session.end);
}
