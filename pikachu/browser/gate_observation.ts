import { ObservationBase } from 'mjswan/observation';
import { quatApply, quatApplyInv, quatInverse, quatMultiply, quatToRot6d, yawQuat } from 'mjswan/math';
import { GateBrake, type BrakeState } from './gate_brake';

type Clip = { joint_pos: number[][]; joint_vel: number[][]; anchor_pos: number[][]; anchor_quat: number[][] };

type RootState = { rootPos?: Float32Array; rootQuat?: Float32Array };
const gateBusy = new WeakMap<object, boolean>();

/** Native V038 HoldState: capture a world anchor after entering a stand command. */
class HoldState {
  private anchor = [0, 0, 0];
  private yaw = 0;
  private elapsed = 0;
  private lastTime = -1;
  private initial = true;
  private wasStand = false;
  private captured = false;

  constructor(private height = 0.225) {}

  reset(): void {
    this.elapsed = 0; this.lastTime = -1; this.initial = true;
    this.wasStand = false; this.captured = false;
  }

  compute(time: number, state: RootState, command: ArrayLike<number>): Float32Array {
    if (!state.rootPos || !state.rootQuat) throw new Error('Standing needs the robot root pose');
    const stand = Math.hypot(command[0], command[1]) < 0.01 && Math.abs(command[2]) < 0.02;
    const entering = stand && !this.wasStand;
    if (entering || !stand) { this.elapsed = 0; this.captured = false; }
    if (this.lastTime >= 0 && stand && !entering) this.elapsed += Math.max(0, time - this.lastTime);
    if (!stand) this.initial = false;
    const forward = quatApply(state.rootQuat, [1, 0, 0]);
    const yaw = Math.atan2(forward[1], forward[0]);
    if (stand && !this.captured && (this.initial || this.elapsed >= 0.5 - 1e-6)) {
      this.anchor = [state.rootPos[0], state.rootPos[1], this.height];
      this.yaw = yaw; this.captured = true;
    }
    const valid = stand && this.captured && this.elapsed >= (this.initial ? 0.2 : 0.5) - 1e-6;
    this.wasStand = stand; this.lastTime = time;
    if (!valid) return new Float32Array(6);
    const dx = state.rootPos[0] - this.anchor[0], dy = state.rootPos[1] - this.anchor[1];
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return Float32Array.from([
      (c * dx + s * dy) / 0.01, (-s * dx + c * dy) / 0.01,
      (state.rootPos[2] - this.anchor[2]) / 0.005,
      Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw), 1,
    ]);
  }
}

export class V038StandHold extends ObservationBase {
  private hold = new HoldState(Number(this.config.stand_height ?? 0.225));
  get size(): number { return 6; }
  reset(): void { this.hold.reset(); }
  compute(state: RootState): Float32Array {
    const context = this.runner.getContext();
    if (!context?.mjData || !context.commandManager) throw new Error('Standing needs a simulation');
    return this.hold.compute(context.mjData.time, state, context.commandManager.getCommand('twist'));
  }
}

/** Restrict the command reaching the crawl policy even when set outside the UI. */
export class GateTwist extends ObservationBase {
  get size(): number { return 3; }
  compute(): Float32Array {
    const manager = this.runner.getContext()?.commandManager;
    if (!manager) throw new Error('Gate needs a command manager');
    if (gateBusy.get(this.runner)) return new Float32Array(3);
    const twist = manager.getCommand('twist');
    const crawl = manager.getCommand('posture')[0] < 0.5;
    const limit = this.config.pilot ? 0.5 : 0.3;
    return Float32Array.from(twist, value => crawl ? Math.max(-limit, Math.min(limit, value)) : value);
  }
}

/** Holds posture and reference state inside one browser simulation. */
export class GateReference extends ObservationBase {
  private target = 1;
  private phase = 1;
  private direction = 0;
  private first = true;
  private lastTime = -1;
  private cached = new Float32Array(59);
  private refOrigin = [0, 0, 0];
  private robotOrigin = [0, 0, 0];
  private delta = [1, 0, 0, 0];
  private hold = new HoldState(Number(this.config.stand_height ?? 0.225));
  private brake = new GateBrake();
  private controlListener: ((e: Event) => void) | null = null;

  get size(): number { return this.config.pilot ? 65 : 59; }

  private ensureControlListener(): void {
    if (this.controlListener || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    this.controlListener = (ev: Event) => {
      const detail = (ev as CustomEvent<{ action?: string }>).detail;
      if (!detail) return;
      if (detail.action === 'forceCrawl') {
        this.target = 0;
        this.phase = 0;
        this.direction = 0;
        this.brake.reset();
        gateBusy.delete(this.runner);
        const manager = this.runner.getContext()?.commandManager;
        if (manager) manager.setValue('posture:biped', 0);
      } else if (detail.action === 'resetHold') {
        this.hold.reset();
      }
    };
    window.addEventListener('pikachu-gate-control', this.controlListener);
  }

  reset(): void {
    this.ensureControlListener();
    this.target = 1; this.phase = 1; this.direction = 0; this.first = true;
    this.lastTime = -1; this.cached = new Float32Array(59);
    this.hold.reset();
    this.brake.reset();
    gateBusy.delete(this.runner);
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event('pikachu-gate-reset'));
    }
  }

  compute(state: RootState & BrakeState): Float32Array {
    this.ensureControlListener();
    const context = this.runner.getContext();
    if (!context?.mjData || !state.rootPos || !state.rootQuat) throw new Error('Gate needs the robot root state');
    const time = context.mjData.time;
    if (time === this.lastTime) return this.cached;
    this.lastTime = time;
    const requested = context.commandManager?.getCommand('posture');
    this.target = requested && requested[0] >= 0.5 ? 1 : 0;
    const braking = this.config.pilot
      ? this.brake.update(time, this.target, this.phase, state)
      : 'ready';
    if (braking === 'cancelled') {
      const revert = this.phase >= 0.5 ? 1 : 0;
      this.target = revert;
      context.commandManager!.setValue('posture:biped', revert);
    }
    const nextClip = (this.target > this.phase ? this.config.up : this.config.down) as Clip;
    const limit = this.config.pilot ? 1 / Math.max(1, nextClip.joint_pos.length - 1) : 0.005;
    const step = this.config.pilot && this.target > this.phase ? limit * Number(this.config.up_playback_speed ?? 1) : limit;
    const change = Math.max(-step, Math.min(step, this.target - this.phase));
    if (braking === 'ready') this.phase = Math.max(0, Math.min(1, this.phase + change));
    const busy = Math.abs(this.target - this.phase) > 1e-6;
    gateBusy.set(this.runner, Boolean(this.config.pilot && busy));
    const dir = braking === 'ready' && Math.abs(this.target - this.phase) > (this.config.pilot ? 1e-6 : 0.02) ? (this.target > this.phase ? 1 : -1) : 0;
    const clip = (dir === 1 ? this.config.up : this.config.down) as Clip;
    const fraction = dir === 1 ? this.phase : 1 - this.phase;
    const frame = Math.max(0, Math.min(clip.joint_pos.length - 1, Math.round(fraction * (clip.joint_pos.length - 1))));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('pikachu-gate-progress', {
        detail: { target: this.target, phase: this.phase, stage: braking, direction: dir, frame,
          notice: braking === 'cancelled' ? '机器人未停稳，已取消切换。请先停止移动。' : undefined },
      }));
    }
    if ((dir !== 0 || braking !== 'ready') && context.commandManager) {
      const twist = context.commandManager.getCommand('twist');
      if (Array.from(twist).some(value => value !== 0)) {
        for (const axis of ['lin_vel_x', 'lin_vel_y', 'ang_vel_z']) {
          context.commandManager.setValue(`twist:${axis}`, 0);
        }
      }
    }
    if (dir !== 0 && dir !== this.direction) {
      this.refOrigin = clip.anchor_pos[frame].slice();
      this.robotOrigin = Array.from(state.rootPos);
      this.delta = yawQuat(quatMultiply(state.rootQuat, quatInverse(clip.anchor_quat[frame])));
    }
    if (this.config.pilot && (dir === 1 || (this.direction === 1 && dir === 0))) this.hold.reset();
    this.direction = dir;
    const originDiff = clip.anchor_pos[frame].map((v, i) => v - this.refOrigin[i]);
    const refPos = quatApply(this.delta, originDiff).map((v, i) => v + this.robotOrigin[i]);
    const refQuat = quatMultiply(this.delta, clip.anchor_quat[frame]);
    const posRel = quatApplyInv(state.rootQuat, refPos.map((v, i) => v - state.rootPos![i]));
    const oriRel = quatToRot6d(quatMultiply(quatInverse(state.rootQuat), refQuat));
    const out = new Float32Array(this.size);
    out.set([this.target, this.phase, this.first ? 1 : 0, dir]);
    out.set(clip.joint_pos[frame], 4); out.set(clip.joint_vel[frame], 27);
    out.set(posRel, 50); out.set(oriRel, 53);
    if (this.config.pilot) {
      out.set(this.hold.compute(time, state, context.commandManager!.getCommand('twist')), 59);
    }
    if (new URLSearchParams(window.location.search).has('pikachu_debug')) {
      (window as any).__pikachuGate = { time, phase: this.phase, target: this.target, direction: dir, stage: braking,
        rootLinVel: Array.from(state.rootLinVel ?? []), rootAngVel: Array.from(state.rootAngVel ?? []),
        rootPos: Array.from(state.rootPos), rootQuat: Array.from(state.rootQuat), frame, observation: Array.from(out) };
    }
    this.first = false; this.cached = out;
    return out;
  }
}
