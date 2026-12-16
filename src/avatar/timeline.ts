/**
 * The playback timeline: clips (one per sign, or per letter of a fingerspelled word) joined by short,
 * eased transitions, so the avatar moves smoothly from the end of one sign to the start of the next.
 * Pure (unit-tested): sample(t) gives the full avatar pose at any time.
 */
import { HAND_FLOATS, POSE_FLOATS, type Motion, type MotionFrame } from "./motion";

export interface Clip {
  /** null = no recording exists: a card with `card` text is shown instead. */
  motion: Motion | null;
  /** Index of the plan item (word) this clip belongs to. */
  item: number;
  /** Index of the letter inside a fingerspelled word, or null. */
  letter: number | null;
  card: string | null;
  /** Playback rate of the motion (letters held too long are played a little faster). */
  rate: number;
  durationMs: number;
}

export interface TimelineOptions {
  transitionMs: number;
  letterTransitionMs: number;
  cardMs: number;
  /** Letters longer than this are sped up to fit. */
  letterMaxMs: number;
}

export const DEFAULT_TIMELINE: TimelineOptions = { transitionMs: 300, letterTransitionMs: 160, cardMs: 700, letterMaxMs: 900 };

export interface AvatarPose {
  left: Float32Array;
  right: Float32Array;
  pose: Float32Array;
  /** 0..1, used to fade parts in and out. */
  leftVisible: number;
  rightVisible: number;
  poseVisible: number;
}

export function createPose(): AvatarPose {
  return {
    left: new Float32Array(HAND_FLOATS),
    right: new Float32Array(HAND_FLOATS),
    pose: new Float32Array(POSE_FLOATS),
    leftVisible: 0,
    rightVisible: 0,
    poseVisible: 0,
  };
}

interface Segment {
  start: number;
  end: number;
  kind: "clip" | "transition";
  /** For a transition: the clip it starts from (it ends at clip + 1). */
  clip: number;
}

export interface Position {
  clip: number;
  item: number;
  letter: number | null;
  card: string | null;
}

/** Builds a clip for a motion (or a card when there is no recording). */
export function makeClip(motion: Motion | null, item: number, letter: number | null, card: string | null, options = DEFAULT_TIMELINE): Clip {
  if (!motion || motion.frames.length === 0) return { motion: null, item, letter, card, rate: 1, durationMs: options.cardMs };
  const rate = letter !== null && motion.durationMs > options.letterMaxMs ? motion.durationMs / options.letterMaxMs : 1;
  return { motion, item, letter, card, rate, durationMs: Math.max(1, motion.durationMs / rate) };
}

const smoothstep = (u: number) => u * u * (3 - 2 * u);

/** Linear blend of two frames at u (0..1) into `out`. */
function blend(a: MotionFrame, b: MotionFrame, u: number, out: AvatarPose): void {
  const part = (pa: Float32Array | null, pb: Float32Array | null, target: Float32Array): number => {
    if (pa && pb) {
      for (let k = 0; k < target.length; k += 1) target[k] = pa[k] + (pb[k] - pa[k]) * u;
      return 1;
    }
    if (pa) {
      target.set(pa);
      return 1 - u;
    }
    if (pb) {
      target.set(pb);
      return u;
    }
    return 0;
  };
  out.leftVisible = part(a.left, b.left, out.left);
  out.rightVisible = part(a.right, b.right, out.right);
  out.poseVisible = part(a.pose, b.pose, out.pose);
}

const EMPTY_FRAME: MotionFrame = { t: 0, left: null, right: null, pose: null };

function frameAt(motion: Motion, t: number, out: AvatarPose): void {
  const frames = motion.frames;
  if (t <= 0 || frames.length === 1) {
    blend(frames[0], frames[0], 0, out);
    return;
  }
  if (t >= motion.durationMs) {
    blend(frames[frames.length - 1], frames[frames.length - 1], 0, out);
    return;
  }
  let low = 0;
  let high = frames.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (frames[mid].t <= t) low = mid;
    else high = mid;
  }
  const a = frames[low];
  const b = frames[high];
  blend(a, b, b.t > a.t ? (t - a.t) / (b.t - a.t) : 0, out);
}

export class Timeline {
  readonly segments: Segment[] = [];
  readonly duration: number;
  private readonly itemStarts = new Map<number, number>();

  constructor(
    readonly clips: readonly Clip[],
    options: TimelineOptions = DEFAULT_TIMELINE,
  ) {
    let t = 0;
    clips.forEach((clip, index) => {
      if (index > 0) {
        const previous = clips[index - 1];
        const sameWord = previous.item === clip.item && clip.letter !== null;
        const length = sameWord ? options.letterTransitionMs : options.transitionMs;
        this.segments.push({ start: t, end: t + length, kind: "transition", clip: index - 1 });
        t += length;
      }
      if (!this.itemStarts.has(clip.item)) this.itemStarts.set(clip.item, t);
      this.segments.push({ start: t, end: t + clip.durationMs, kind: "clip", clip: index });
      t += clip.durationMs;
    });
    this.duration = t;
  }

  get itemCount(): number {
    return this.clips.length === 0 ? 0 : this.clips[this.clips.length - 1].item + 1;
  }

  /** Start time of a plan item (the first sign or letter of that word). */
  itemStart(item: number): number {
    return this.itemStarts.get(item) ?? 0;
  }

  private segmentAt(t: number): number {
    let low = 0;
    let high = this.segments.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.segments[mid].start <= t) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  /** Fills `out` with the avatar pose at time t and says which word/letter is showing. */
  sample(time: number, out: AvatarPose): Position {
    if (this.segments.length === 0) {
      out.leftVisible = 0;
      out.rightVisible = 0;
      out.poseVisible = 0;
      return { clip: -1, item: -1, letter: null, card: null };
    }
    const t = Math.min(Math.max(time, 0), this.duration);
    const segment = this.segments[this.segmentAt(t)];
    if (segment.kind === "clip") {
      const clip = this.clips[segment.clip];
      if (clip.motion) frameAt(clip.motion, (t - segment.start) * clip.rate, out);
      else blend(EMPTY_FRAME, EMPTY_FRAME, 0, out);
      return { clip: segment.clip, item: clip.item, letter: clip.letter, card: clip.motion ? null : clip.card };
    }
    // Transition: from the last frame of one clip to the first frame of the next, eased.
    const from = this.clips[segment.clip];
    const to = this.clips[segment.clip + 1];
    const a = from.motion ? from.motion.frames[from.motion.frames.length - 1] : EMPTY_FRAME;
    const b = to.motion ? to.motion.frames[0] : EMPTY_FRAME;
    const u = smoothstep((t - segment.start) / Math.max(1, segment.end - segment.start));
    blend(a, b, u, out);
    // The label switches halfway through the transition.
    const shown = u < 0.5 ? from : to;
    return { clip: u < 0.5 ? segment.clip : segment.clip + 1, item: shown.item, letter: shown.letter, card: null };
  }
}
