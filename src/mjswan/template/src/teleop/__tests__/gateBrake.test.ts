import { describe, expect, it } from 'vitest';
import { GateBrake } from '../../../../../../pikachu/browser/gate_brake';

const stopped = { rootLinVel: [0, 0, 0], rootAngVel: [0, 0, 0], rootQuat: [1, 0, 0, 0] };
const moving = { ...stopped, rootLinVel: [0.5, 0, 0] };

describe('moving biped to crawl and crawl to biped', () => {
  it('keeps interior transitions unchanged', () => {
    const brake = new GateBrake();
    expect(brake.update(0, 0, 0.5, moving)).toBe('ready');
    expect(brake.update(0, 1, 0.5, moving)).toBe('ready');
  });

  it('leaves crawl-to-biped settling to the native-aligned orchestrator', () => {
    const brake = new GateBrake();
    expect(brake.update(0, 1, 0, moving)).toBe('ready');
  });

  it('continues braking with a zero command until measured velocity stays low', () => {
    const brake = new GateBrake();
    expect(brake.update(0, 0, 1, moving)).toBe('braking');
    expect(brake.update(0.8, 0, 1, moving)).toBe('braking');
    expect(brake.update(1, 0, 1, stopped)).toBe('braking');
    expect(brake.update(1.31, 0, 1, stopped)).toBe('ready');
  });

  it('observes minimum braking and continuous stability for stationary requests', () => {
    const brake = new GateBrake();
    expect(brake.update(0, 0, 1, stopped)).toBe('braking');
    expect(brake.update(0.31, 0, 1, stopped)).toBe('braking');
    expect(brake.update(0.61, 0, 1, stopped)).toBe('ready');
  });

  it('restarts the stability window after renewed movement', () => {
    const brake = new GateBrake();
    brake.update(0, 0, 1, moving);
    brake.update(1, 0, 1, stopped);
    brake.update(1.2, 0, 1, moving);
    expect(brake.update(1.31, 0, 1, stopped)).toBe('braking');
    expect(brake.update(1.5, 0, 1, stopped)).toBe('braking');
    expect(brake.update(1.62, 0, 1, stopped)).toBe('ready');
  });

  it('cannot start while spinning or leaning, and cancels after five seconds', () => {
    for (const state of [
      { ...stopped, rootAngVel: [0, 0, 0.5] },
      { ...stopped, rootQuat: [Math.SQRT1_2, 0, Math.SQRT1_2, 0] },
    ]) {
      const brake = new GateBrake();
      expect(brake.update(0, 0, 1, state)).toBe('braking');
      expect(brake.update(5, 0, 1, state)).toBe('cancelled');
    }
  });

  it('does not advance without finite motion measurements', () => {
    for (const state of [{}, { ...stopped, rootLinVel: [NaN, 0, 0] },
      { ...stopped, rootQuat: [0, 0, 0, 0] }, { ...stopped, rootQuat: [1, 0, 0] },
      { ...stopped, rootQuat: [2, 0, 0, 0] }, { ...stopped, rootQuat: [NaN, 0, 0, 0] }]) {
      const brake = new GateBrake();
      expect(brake.update(0, 0, 1, state)).toBe('braking');
      expect(brake.update(5, 0, 1, state)).toBe('cancelled');
    }
  });

  it('clears pending braking on cancellation and simulation reset', () => {
    const brake = new GateBrake();
    brake.update(0, 0, 1, moving);
    expect(brake.update(0.1, 1, 1, moving)).toBe('ready');
    expect(brake.update(0.2, 0, 1, stopped)).toBe('braking');
    brake.update(10, 0, 1, moving);
    brake.reset();
    expect(brake.update(0, 0, 1, stopped)).toBe('braking');
  });
});
