import { describe, expect, it, vi } from 'vitest';
import { V038SafetySupervisor } from '../v038Safety';
import type { ControlStepContext } from '../../engine/types';

function makeCtx(overrides: Partial<ControlStepContext> = {}): ControlStepContext {
  const n = 23;
  return {
    dt: 0.02,
    time: 0.02,
    rootPos: new Float32Array([0, 0, 0.225]),
    rootQuat: new Float32Array([1, 0, 0, 0]),
    rootLinVelW: new Float32Array([0, 0, 0]),
    rootAngVelB: new Float32Array([0, 0, 0]),
    imuQuat: new Float32Array([1, 0, 0, 0]),
    imuAngVel: new Float32Array([0, 0, 0]),
    imuMountQuat: new Float32Array([1, 0, 0, 0]),
    jointPos: new Float32Array(n),
    jointVel: new Float32Array(n),
    jointLimitsLo: new Float32Array(n).fill(-2.5),
    jointLimitsHi: new Float32Array(n).fill(2.5),
    actuatorForce: new Float32Array(n),
    actuatorForceLimit: new Float32Array(n).fill(10),
    baseAction: new Float32Array(n),
    fresh: true,
    setActuatorDamping: vi.fn(),
    setCommand: vi.fn(),
    getCommand: () => new Float32Array(3),
    ...overrides,
  };
}

describe('V038SafetySupervisor', () => {
  const joints = Array.from({ length: 23 }, (_, i) => `j${i}`);
  const bipedRef = [1, 0, 0, 0];
  const crawlRef = [0.7576, 0, 0.6527, 0];

  it('passes nominal upright standing state', () => {
    const sup = new V038SafetySupervisor(joints, bipedRef, crawlRef);
    const ctx = makeCtx();
    expect(sup.evaluatePreStep(ctx, 'biped', false)).toBe(false);
    expect(sup.evaluateOutput(ctx, new Float32Array(23))).toBe(true);
    const snap = sup.snapshot();
    expect(snap.latched).toBe(false);
    expect(snap.stages.health).toBe('pass');
    expect(snap.stages.imu).toBe('pass');
    expect(snap.stages.motor).toBe('pass');
    expect(snap.stages.output).toBe('pass');
  });

  it('trips on hard gyro threshold and latches until release or restart', () => {
    const sup = new V038SafetySupervisor(joints, bipedRef, crawlRef);
    const setDamping = vi.fn();
    const ctx = makeCtx({ imuAngVel: new Float32Array([13, 0, 0]), setActuatorDamping: setDamping });
    expect(sup.evaluatePreStep(ctx, 'biped', false)).toBe(true);
    sup.enforceDamping();
    expect(setDamping).toHaveBeenCalledWith(true, 1.5);
    expect(sup.latched).toBe(true);
    expect(sup.ruleKey).toBe('gyro');

    sup.releaseLatchForRecovery();
    expect(sup.latched).toBe(false);
    expect(setDamping).toHaveBeenLastCalledWith(false);
  });

  it('suppresses attitude/gyro trips during recovery while keeping joint_limit active', () => {
    const sup = new V038SafetySupervisor(joints, bipedRef, crawlRef);
    const tilted = makeCtx({
      imuQuat: new Float32Array([0, 1, 0, 0]), // 180 deg inverted
      imuAngVel: new Float32Array([15, 0, 0]),
    });
    expect(sup.evaluatePreStep(tilted, 'recovery', true)).toBe(false);

    const overLimitPos = new Float32Array(23);
    overLimitPos[0] = 2.8; // 0.3 rad beyond 2.5 hard limit (0.20)
    const overCtx = makeCtx({ jointPos: overLimitPos });
    expect(sup.evaluatePreStep(overCtx, 'recovery', true)).toBe(true);
    expect(sup.ruleKey).toBe('joint_limit');
  });

  it('supports manual damping and shutdown damping', () => {
    const sup = new V038SafetySupervisor(joints, bipedRef, crawlRef);
    const setDamping = vi.fn();
    sup.evaluatePreStep(makeCtx({ setActuatorDamping: setDamping }), 'biped', false);
    sup.enterShutdownDamping();
    expect(setDamping).toHaveBeenLastCalledWith(true, 1);
    expect(sup.latched).toBe(false);
    sup.restoreActuatorGains();
    expect(setDamping).toHaveBeenLastCalledWith(false);

    sup.requestManualDamping();
    expect(sup.latched).toBe(true);
    expect(sup.ruleKey).toBe('manual');
  });

  it('tracks per-frame reference quaternion during transition_down and transition_up', () => {
    const downFrames = [bipedRef, [0.9239, 0, 0.3827, 0], crawlRef];
    const upFrames = [crawlRef, [0.9239, 0, 0.3827, 0], bipedRef];
    const sup = new V038SafetySupervisor(joints, bipedRef, crawlRef, undefined, downFrames, upFrames);
    // Frame 0 of transition_down is still upright (bipedRef) -> 0 deg error, no trip!
    expect(sup.evaluatePreStep(makeCtx({ imuQuat: new Float32Array(bipedRef) }), 'transition_down', false, 0)).toBe(false);
    expect(sup.snapshot().values.attitude).toBeLessThan(1);
    // Frame 1 of transition_up is mid-pitch -> 0 deg error when matching frame 1!
    expect(sup.evaluatePreStep(makeCtx({ imuQuat: new Float32Array([0.9239, 0, 0.3827, 0]) }), 'transition_up', false, 1)).toBe(false);
    expect(sup.snapshot().values.attitude).toBeLessThan(1);
  });

  it('trips after 0.12 s at 17 degrees only in steady biped mode', () => {
    const halfAngle = 17 * Math.PI / 360;
    const ctx = makeCtx({ imuQuat: new Float32Array([Math.cos(halfAngle), 0, Math.sin(halfAngle), 0]) });
    for (const mode of ['biped', 'crawl', 'motion_biped', 'transition_up', 'transition_down']) {
      const sup = new V038SafetySupervisor(joints, bipedRef, bipedRef);
      for (let i = 0; i < 5; i++) expect(sup.evaluatePreStep(ctx, mode, false)).toBe(false);
      expect(sup.evaluatePreStep(ctx, mode, false)).toBe(mode === 'biped');
      expect(sup.snapshot().rules.find((r) => r.key === 'attitude')?.trip).toBe(mode === 'biped' ? 15 : 45);
    }
  });

  it('resets the attitude timer on scope change and uses configured protection damping', () => {
    const sup = new V038SafetySupervisor(joints, bipedRef, bipedRef, { damping: { protection_scale: 1.75 } });
    const halfAngle = 17 * Math.PI / 360;
    const setDamping = vi.fn();
    const ctx = makeCtx({ imuQuat: new Float32Array([Math.cos(halfAngle), 0, Math.sin(halfAngle), 0]), setActuatorDamping: setDamping });
    for (let i = 0; i < 5; i++) expect(sup.evaluatePreStep(ctx, 'biped', false)).toBe(false);
    expect(sup.evaluatePreStep(ctx, 'motion_biped', false)).toBe(false);
    for (let i = 0; i < 5; i++) expect(sup.evaluatePreStep(ctx, 'biped', false)).toBe(false);
    expect(sup.evaluatePreStep(ctx, 'biped', false)).toBe(true);
    for (let i = 0; i < 10; i++) sup.enforceDamping();
    expect(setDamping).toHaveBeenLastCalledWith(true, 1.75);
    sup.releaseLatchForRecovery();
    expect(setDamping).toHaveBeenLastCalledWith(false);
  });
});
