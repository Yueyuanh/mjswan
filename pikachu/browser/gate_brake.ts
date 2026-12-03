export type BrakeState = {
  rootLinVel?: ArrayLike<number>;
  rootAngVel?: ArrayLike<number>;
  rootQuat?: ArrayLike<number>;
};

/** Finish stopping under the biped actor before giving control to the down actor. */
export class GateBrake {
  private started: number | null = null;
  private stableSince: number | null = null;

  reset(): void { this.started = this.stableSince = null; }

  update(time: number, target: number, phase: number, state: BrakeState, twist: ArrayLike<number>): 'ready' | 'braking' | 'cancelled' {
    if (target !== 0 || phase < 1 - 1e-6) { this.reset(); return 'ready'; }
    const linear = state.rootLinVel, angular = state.rootAngVel, quat = state.rootQuat;
    const measured = linear && angular && quat &&
      [linear[0], linear[1], angular[0], angular[1], angular[2], ...Array.from(quat)].every(Number.isFinite);
    const stable = Boolean(measured && Math.hypot(linear![0], linear![1]) <= 0.06 &&
      Math.hypot(angular![0], angular![1], angular![2]) <= 0.2 &&
      1 - 2 * (quat![1] ** 2 + quat![2] ** 2) >= Math.cos(Math.PI / 9));
    if (this.started === null) {
      if (stable && Math.hypot(twist[0], twist[1], twist[2]) < 0.02) return 'ready';
      this.started = time;
    }
    this.stableSince = stable ? this.stableSince ?? time : null;
    if (time - this.started >= 0.6 && this.stableSince !== null && time - this.stableSince >= 0.3) {
      this.reset();
      return 'ready';
    }
    if (time - this.started >= 5) { this.reset(); return 'cancelled'; }
    return 'braking';
  }
}
