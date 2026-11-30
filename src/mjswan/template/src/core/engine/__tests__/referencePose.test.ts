import { describe, expect, it, vi } from 'vitest';
import { mjswanRuntime } from '../runtime';

describe('kinematic reference poses', () => {
  it('writes named joints and xyzw root on a paused scene without physics steps', () => {
    const forward = vi.fn();
    const snapshot = vi.fn();
    const runtime = {
      running: false,
      mjModel: { jnt_qposadr: [0, 7] },
      mjData: { qpos: new Float64Array(8) },
      mujoco: {
        mjtObj: { mjOBJ_JOINT: { value: 3 } },
        mj_name2id: (_model: unknown, _type: number, name: string) =>
          name === 'robot/floating_base' ? 0 : name === 'robot/tail_pitch_joint' ? 1 : -1,
        mj_forward: forward,
      },
      updateCachedState: snapshot,
    };
    const pose = { root_pos: [1, 2, 3], root_quat: [0, 0, 0.6, 0.8], joint_pos: { tail_pitch_joint: -2 } };
    mjswanRuntime.prototype.setKinematicPose.call(runtime as never, pose);
    expect([...runtime.mjData.qpos]).toEqual([1, 2, 3, 0.8, 0, 0, 0.6, -2]);
    expect(forward).toHaveBeenCalledOnce();
    expect(snapshot).toHaveBeenCalledOnce();
    runtime.running = true;
    expect(() => mjswanRuntime.prototype.setKinematicPose.call(runtime as never, pose)).toThrow('paused');
    expect(forward).toHaveBeenCalledOnce();
  });
});
