export type BrakeState = {
  rootLinVel?: ArrayLike<number>;
  rootAngVel?: ArrayLike<number>;
  rootQuat?: ArrayLike<number>;
};

/** Finish stopping under the steady actor before giving control to a transition actor. */
export class GateBrake {
  private started: number | null = null;
  private stableSince: number | null = null;

  reset(): void { this.started = this.stableSince = null; }

  update(time: number, target: number, phase: number, state: BrakeState): 'ready' | 'braking' | 'cancelled' {
    if (target !== 0 || phase < 1 - 1e-6) { this.reset(); return 'ready'; }
    const linear = state.rootLinVel, angular = state.rootAngVel, quat = state.rootQuat;
    const measured = linear && angular && quat && quat.length === 4 &&
      [linear[0], linear[1], angular[0], angular[1], angular[2], ...Array.from(quat)].every(Number.isFinite) &&
      Math.abs(Math.hypot(...Array.from(quat)) - 1) < 0.05;
    const linSpeed = measured ? Math.hypot(linear![0], linear![1]) : Infinity;
    const angSpeed = measured ? Math.hypot(angular![0], angular![1], angular![2]) : Infinity;
    const stable = Boolean(measured && linSpeed <= 0.06 && angSpeed <= 0.2 &&
      1 - 2 * (quat![1] ** 2 + quat![2] ** 2) >= Math.cos(Math.PI / 9));
    this.started ??= time;
    this.stableSince = stable ? this.stableSince ?? time : null;
    if (time - this.started >= 0.6 && this.stableSince !== null && time - this.stableSince >= 0.3) {
      this.reset();
      return 'ready';
    }
    if (time - this.started >= 5) { this.reset(); return 'cancelled'; }
    return 'braking';
  }
}
