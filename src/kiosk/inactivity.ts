/** Inactivity tracking for kiosk mode (pure; the clock is passed in, so it is unit-tested). */
export class InactivityTimer {
  private last: number;
  private fired = false;

  constructor(
    readonly timeoutMs: number,
    now: number,
  ) {
    this.last = now;
  }

  /** Someone did something: start counting again. */
  poke(now: number): void {
    this.last = now;
    this.fired = false;
  }

  /** True exactly once when the timeout passes without activity. */
  check(now: number): boolean {
    if (this.fired || now - this.last < this.timeoutMs) return false;
    this.fired = true;
    return true;
  }

  /** Milliseconds until the timeout (0 when already reached). */
  remaining(now: number): number {
    return Math.max(0, this.timeoutMs - (now - this.last));
  }
}
