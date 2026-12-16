/**
 * Picks which detected hands belong to the signer, before left/right assignment.
 *
 * MediaPipe sometimes reports:
 *  - the SAME hand twice (two boxes on one hand), which filled both the left and the right slot;
 *  - hands of other people (a visitor behind the signer at an exhibition), which took a slot from the
 *    signer's real second hand.
 * The live tracker therefore asks MediaPipe for a few more hands than it needs and this module keeps
 * at most two: duplicates removed, hands that cannot be the signer's dropped (when the body is seen),
 * the rest ranked by closeness to the signer's wrists, then by MediaPipe's score.
 */

/** One detected hand, in normalized image coordinates. */
export interface HandCandidate {
  /** 21 × (x, y) is enough here: [x0, y0, x1, y1, …]. */
  points: ArrayLike<number>;
  score: number;
}

/** The signer's body from the pose model, in normalized image coordinates. */
export interface BodyAnchor {
  leftShoulderX: number;
  leftShoulderY: number;
  rightShoulderX: number;
  rightShoulderY: number;
  /** Pose wrists, used to rank hands (null when the pose did not really see the wrist). */
  leftWrist: [number, number] | null;
  rightWrist: [number, number] | null;
}

/** Mean distance (frame-height units) between two hands' points under which they are one hand. */
const DUPLICATE_DISTANCE = 0.035;
/** A wrist further than this many shoulder widths from both shoulders is out of the signer's reach. */
const MAX_REACH_SHOULDERS = 2.6;
/** A palm smaller than this many shoulder widths is a hand far behind the signer. */
const MIN_PALM_SHOULDERS = 0.07;

const WRIST = 0;
const INDEX_MCP = 5;
const MIDDLE_MCP = 9;
const PINKY_MCP = 17;
const POINTS = 21;

function px(hand: HandCandidate, i: number): number {
  return hand.points[i * 2];
}

function py(hand: HandCandidate, i: number): number {
  return hand.points[i * 2 + 1];
}

function handDistance(a: HandCandidate, b: HandCandidate, aspect: number): number {
  let sum = 0;
  for (let i = 0; i < POINTS; i += 1) sum += Math.hypot((px(a, i) - px(b, i)) * aspect, py(a, i) - py(b, i));
  return sum / POINTS;
}

/** Largest palm edge (wrist–index, wrist–pinky, index–pinky knuckles): robust to a hand turned sideways. */
function palmSize(hand: HandCandidate, aspect: number): number {
  const d = (i: number, j: number) => Math.hypot((px(hand, i) - px(hand, j)) * aspect, py(hand, i) - py(hand, j));
  return Math.max(d(WRIST, INDEX_MCP), d(WRIST, PINKY_MCP), d(INDEX_MCP, PINKY_MCP), d(WRIST, MIDDLE_MCP));
}

/**
 * Indices (into `hands`) of at most `max` hands to use, in MediaPipe's original order.
 * `aspect` = frame width ÷ height.
 */
export function selectSignerHands(
  hands: readonly HandCandidate[],
  body: BodyAnchor | null,
  aspect: number,
  max = 2,
): number[] {
  if (hands.length === 0) return [];

  // 1. Duplicates: keep the better-scored copy.
  const order = hands.map((_, index) => index).sort((a, b) => hands[b].score - hands[a].score);
  const unique: number[] = [];
  for (const index of order) {
    if (unique.every((kept) => handDistance(hands[kept], hands[index], aspect) > DUPLICATE_DISTANCE)) unique.push(index);
  }

  // 2. Out of the signer's reach, or far smaller than the signer's own hands.
  let candidates = unique;
  let rank = (index: number) => -hands[index].score;
  if (body) {
    const shoulderWidth = Math.hypot((body.leftShoulderX - body.rightShoulderX) * aspect, body.leftShoulderY - body.rightShoulderY);
    if (shoulderWidth > 0.02) {
      const plausible = unique.filter((index) => {
        const hand = hands[index];
        const toLeft = Math.hypot((px(hand, WRIST) - body.leftShoulderX) * aspect, py(hand, WRIST) - body.leftShoulderY);
        const toRight = Math.hypot((px(hand, WRIST) - body.rightShoulderX) * aspect, py(hand, WRIST) - body.rightShoulderY);
        const reach = Math.min(toLeft, toRight) / shoulderWidth;
        return reach <= MAX_REACH_SHOULDERS && palmSize(hand, aspect) / shoulderWidth >= MIN_PALM_SHOULDERS;
      });
      // Never drop every hand on the pose's word alone: the pose itself may be on the wrong person.
      if (plausible.length > 0) candidates = plausible;
    }
    const wrists = [body.leftWrist, body.rightWrist].filter((wrist): wrist is [number, number] => wrist !== null);
    if (wrists.length > 0) {
      rank = (index: number) => {
        const hand = hands[index];
        return Math.min(...wrists.map(([x, y]) => Math.hypot((px(hand, WRIST) - x) * aspect, py(hand, WRIST) - y)));
      };
    }
  }

  // 3. Best `max`, back in MediaPipe's order (its order carries the handedness labels' pairing).
  return [...candidates]
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, max)
    .sort((a, b) => a - b);
}
