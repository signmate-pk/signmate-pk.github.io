/**
 * Playback state and clock: play/pause, replay, speed (0.5×–2×), loop, and stepping word by word.
 * The render loop calls tick(now) every animation frame; React only hears about changes that matter
 * (word, letter, playing), never every frame.
 */
import type { Timeline } from "./timeline";

export const SPEEDS = [0.5, 0.75, 1, 1.5, 2] as const;

export interface PlayerState {
  playing: boolean;
  ended: boolean;
  speed: number;
  loop: boolean;
  /** Current plan item (word), -1 when nothing is loaded. */
  item: number;
  letter: number | null;
  card: string | null;
  itemCount: number;
}

const INITIAL: PlayerState = { playing: false, ended: false, speed: 1, loop: false, item: -1, letter: null, card: null, itemCount: 0 };

export class Player {
  private timeline: Timeline | null = null;
  private time = 0;
  private lastNow: number | null = null;
  private state: PlayerState = INITIAL;
  private readonly listeners = new Set<() => void>();
  /** Set when something changed that the renderer must draw even while paused. */
  dirty = true;

  readonly getState = (): PlayerState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(patch: Partial<PlayerState>): void {
    const next = { ...this.state, ...patch };
    const changed = (Object.keys(patch) as (keyof PlayerState)[]).some((key) => next[key] !== this.state[key]);
    if (!changed) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  getTimeline(): Timeline | null {
    return this.timeline;
  }

  getTime(): number {
    return this.time;
  }

  load(timeline: Timeline, autoplay = true): void {
    this.timeline = timeline;
    this.time = 0;
    this.lastNow = null;
    this.dirty = true;
    this.update({ itemCount: timeline.itemCount, item: timeline.itemCount > 0 ? 0 : -1, letter: null, card: null, ended: false, playing: autoplay && timeline.duration > 0 });
  }

  play(): void {
    if (!this.timeline || this.timeline.duration === 0) return;
    if (this.state.ended) this.time = 0;
    this.lastNow = null;
    this.update({ playing: true, ended: false });
  }

  pause(): void {
    this.update({ playing: false });
  }

  toggle(): void {
    if (this.state.playing) this.pause();
    else this.play();
  }

  replay(): void {
    this.time = 0;
    this.dirty = true;
    this.play();
  }

  setSpeed(speed: number): void {
    this.update({ speed });
  }

  setLoop(loop: boolean): void {
    this.update({ loop });
  }

  /** Jumps to the start of a word and pauses there (step mode). */
  seekItem(item: number): void {
    if (!this.timeline || this.state.itemCount === 0) return;
    const target = Math.max(0, Math.min(this.state.itemCount - 1, item));
    this.time = this.timeline.itemStart(target);
    this.lastNow = null;
    this.dirty = true;
    this.update({ item: target, ended: false });
  }

  next(): void {
    this.pause();
    this.seekItem(this.state.item + 1);
  }

  previous(): void {
    this.pause();
    this.seekItem(this.state.item - 1);
  }

  /** Advances the clock; returns the time to draw. */
  tick(now: number): number {
    const timeline = this.timeline;
    if (!timeline) return 0;
    if (this.state.playing) {
      if (this.lastNow !== null) this.time += (now - this.lastNow) * this.state.speed;
      this.lastNow = now;
      if (this.time >= timeline.duration) {
        if (this.state.loop) {
          this.time = 0;
        } else {
          this.time = timeline.duration;
          this.update({ playing: false, ended: true });
        }
      }
    } else {
      this.lastNow = null;
    }
    return this.time;
  }

  /** Called by the renderer with what it is showing, so the word highlight follows playback. */
  report(item: number, letter: number | null, card: string | null): void {
    this.update({ item, letter, card });
  }
}
