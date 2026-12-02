export const FIXED_STEP_SEC = 1 / 60;
const MAX_FRAME_STEPS = 3;
const STEP_EPSILON = 1e-9;

/** RAF may run at any rate; simulation only sees whole 60 Hz ticks. */
export class FixedStepClock {
  private accumulator = 0;

  advance(frameDt: number, rate = 1): void {
    this.accumulator += Math.min(Math.max(0, frameDt), FIXED_STEP_SEC * MAX_FRAME_STEPS) * rate;
  }

  takeStep(): boolean {
    if (this.accumulator + STEP_EPSILON < FIXED_STEP_SEC) return false;
    this.accumulator = Math.max(0, this.accumulator - FIXED_STEP_SEC);
    return true;
  }

  get pendingSeconds(): number {
    return this.accumulator;
  }

  get alpha(): number {
    return Math.min(1, this.accumulator / FIXED_STEP_SEC);
  }

  reset(): void {
    this.accumulator = 0;
  }
}
