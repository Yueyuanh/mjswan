import { describe, expect, it } from 'vitest';
import { GateBrake } from '../../../../../../pikachu/browser/gate_brake';

const stopped = { rootLinVel: [0, 0, 0], rootAngVel: [0, 0, 0], rootQuat: [1, 0, 0, 0] };
const moving = { ...stopped, rootLinVel: [0.5, 0, 0] };
const zero = [0, 0, 0];

describe('moving biped to crawl', () => {
  it('keeps stationary down and every up/interior transition unchanged', () => {
    const brake = new GateBrake();
    expect(brake.update(0, 0, 1, stopped, zero)).toBe('ready');
    expect(brake.update(0, 1, 0, moving, [0.5, 0, 0])).toBe('ready');
    expect(brake.update(0, 0, 0.5, moving, [0.5, 0, 0])).toBe('ready');
  });

  it('continues braking with a zero command until measured velocity stays low', () => {
    const brake = new GateBrake();
    expect(brake.update(0, 0, 1, moving, zero)).toBe('braking');
    expect(brake.update(0.8, 0, 1, moving, zero)).toBe('braking');
    expect(brake.update(1, 0, 1, stopped, zero)).toBe('braking');
    expect(brake.update(1.31, 0, 1, stopped, zero)).toBe('ready');
  });

  it('requires minimum settling time even when the moving command was just released', () => {
    const brake = new GateBrake();
    expect(brake.update(0, 0, 1, stopped, [0.6, 0, 0])).toBe('braking');
    expect(brake.update(0.31, 0, 1, stopped, zero)).toBe('braking');
    expect(brake.update(0.61, 0, 1, stopped, zero)).toBe('ready');
  });

  it('restarts the stability window after renewed movement', () => {
    const brake = new GateBrake();
    brake.update(0, 0, 1, moving, zero);
    brake.update(1, 0, 1, stopped, zero);
    brake.update(1.2, 0, 1, moving, zero);
    expect(brake.update(1.31, 0, 1, stopped, zero)).toBe('braking');
    expect(brake.update(1.5, 0, 1, stopped, zero)).toBe('braking');
    expect(brake.update(1.62, 0, 1, stopped, zero)).toBe('ready');
  });

  it('cannot start while spinning or leaning, and cancels after five seconds', () => {
    for (const state of [
      { ...stopped, rootAngVel: [0, 0, 0.5] },
      { ...stopped, rootQuat: [Math.SQRT1_2, 0, Math.SQRT1_2, 0] },
    ]) {
      const brake = new GateBrake();
      expect(brake.update(0, 0, 1, state, zero)).toBe('braking');
      expect(brake.update(5, 0, 1, state, zero)).toBe('cancelled');
    }
  });

  it('does not advance without finite motion measurements', () => {
    for (const state of [{}, { ...stopped, rootLinVel: [NaN, 0, 0] }]) {
      const brake = new GateBrake();
      expect(brake.update(0, 0, 1, state, zero)).toBe('braking');
      expect(brake.update(5, 0, 1, state, zero)).toBe('cancelled');
    }
  });

  it('clears pending braking on cancellation and simulation reset', () => {
    const brake = new GateBrake();
    brake.update(0, 0, 1, moving, zero);
    expect(brake.update(0.1, 1, 1, moving, zero)).toBe('ready');
    expect(brake.update(0.2, 0, 1, stopped, zero)).toBe('ready');
    brake.update(10, 0, 1, moving, zero);
    brake.reset();
    expect(brake.update(0, 0, 1, stopped, zero)).toBe('ready');
  });
});
