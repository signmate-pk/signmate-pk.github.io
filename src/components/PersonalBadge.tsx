import { PERSONAL_PRIORITY_MIN } from "../datasets/origin";

/** Hover text: how many of the word's recordings are the user's own, and whether they take priority. */
export function personalTitle(count: number, total?: number): string {
  const starter = total !== undefined ? Math.max(0, total - count) : 0;
  return [
    `${count} of your own recording${count === 1 ? "" : "s"}`,
    starter > 0 ? `${starter} from the starter library` : null,
    count >= PERSONAL_PRIORITY_MIN
      ? "yours are matched first: starter recordings must be much closer to win"
      : `${PERSONAL_PRIORITY_MIN - count} more and yours are matched first`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * "YOURS 3": the word has the user's own recordings (the rest come from the starter library). Solid once
 * there are enough (PERSONAL_PRIORITY_MIN) for them to take priority in matching. Nothing for 0.
 */
export function PersonalBadge({ count, total }: { count: number; total?: number }) {
  if (count <= 0) return null;
  const priority = count >= PERSONAL_PRIORITY_MIN;
  return (
    <span className={`personal-badge${priority ? " personal-badge--priority" : ""}`} title={personalTitle(count, total)}>
      yours {count}
    </span>
  );
}
