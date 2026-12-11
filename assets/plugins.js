// src/core/observation/ObservationBase.ts
var ObservationBase = class {
  constructor(runner, config) {
    this.runner = runner;
    this.config = config;
  }
};

// src/core/observation/math.ts
function normalizeQuat(quat) {
  const w = quat[0] ?? 1;
  const x = quat[1] ?? 0;
  const y = quat[2] ?? 0;
  const z = quat[3] ?? 0;
  const n = Math.hypot(w, x, y, z);
  if (n < 1e-9) {
    return [1, 0, 0, 0];
  }
  const inv = 1 / n;
  return [w * inv, x * inv, y * inv, z * inv];
}
function quatMultiply(a, b) {
  const aw = a[0] ?? 1;
  const ax = a[1] ?? 0;
  const ay = a[2] ?? 0;
  const az = a[3] ?? 0;
  const bw = b[0] ?? 1;
  const bx = b[1] ?? 0;
  const by = b[2] ?? 0;
  const bz = b[3] ?? 0;
  return [
    aw * bw - ax * bx - ay * by - az * bz,
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw
  ];
}
function quatInverse(quat) {
  const w = quat[0] ?? 1;
  const x = quat[1] ?? 0;
  const y = quat[2] ?? 0;
  const z = quat[3] ?? 0;
  const normSq = w * w + x * x + y * y + z * z;
  if (normSq < 1e-9) {
    return [1, 0, 0, 0];
  }
  const inv = 1 / normSq;
  return [w * inv, -x * inv, -y * inv, -z * inv];
}
function quatApply(quat, vec) {
  const w = quat[0] ?? 1;
  const x = quat[1] ?? 0;
  const y = quat[2] ?? 0;
  const z = quat[3] ?? 0;
  const vx = vec[0] ?? 0;
  const vy = vec[1] ?? 0;
  const vz = vec[2] ?? 0;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  const cx = y * tz - z * ty;
  const cy = z * tx - x * tz;
  const cz = x * ty - y * tx;
  return [vx + w * tx + cx, vy + w * ty + cy, vz + w * tz + cz];
}
function quatApplyInv(quat, vec) {
  const w = quat[0] ?? 1;
  const x = quat[1] ?? 0;
  const y = quat[2] ?? 0;
  const z = quat[3] ?? 0;
  const vx = vec[0] ?? 0;
  const vy = vec[1] ?? 0;
  const vz = vec[2] ?? 0;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  const cx = y * tz - z * ty;
  const cy = z * tx - x * tz;
  const cz = x * ty - y * tx;
  return [vx - w * tx + cx, vy - w * ty + cy, vz - w * tz + cz];
}
function yawQuat(quat) {
  const w = quat[0] ?? 1;
  const x = quat[1] ?? 0;
  const y = quat[2] ?? 0;
  const z = quat[3] ?? 0;
  const yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
  return [Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)];
}
function quatToRot6d(quat) {
  const [w, x, y, z] = normalizeQuat(quat);
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;
  const r00 = 1 - 2 * (yy + zz);
  const r01 = 2 * (xy - wz);
  const r10 = 2 * (xy + wz);
  const r11 = 1 - 2 * (xx + zz);
  const r20 = 2 * (xz - wy);
  const r21 = 2 * (yz + wx);
  return [r00, r01, r10, r11, r20, r21];
}

// ../../../pikachu/browser/gate_brake.ts
var GateBrake = class {
  started = null;
  stableSince = null;
  reset() {
    this.started = this.stableSince = null;
  }
  update(time, target, phase, state) {
    if (target !== 0 || phase < 1 - 1e-6) {
      this.reset();
      return "ready";
    }
    const linear = state.rootLinVel, angular = state.rootAngVel, quat = state.rootQuat;
    const measured = linear && angular && quat && quat.length === 4 && [linear[0], linear[1], angular[0], angular[1], angular[2], ...Array.from(quat)].every(Number.isFinite) && Math.abs(Math.hypot(...Array.from(quat)) - 1) < 0.05;
    const linSpeed = measured ? Math.hypot(linear[0], linear[1]) : Infinity;
    const angSpeed = measured ? Math.hypot(angular[0], angular[1], angular[2]) : Infinity;
    const stable = Boolean(measured && linSpeed <= 0.06 && angSpeed <= 0.2 && 1 - 2 * (quat[1] ** 2 + quat[2] ** 2) >= Math.cos(Math.PI / 9));
    this.started ??= time;
    this.stableSince = stable ? this.stableSince ?? time : null;
    if (time - this.started >= 0.6 && this.stableSince !== null && time - this.stableSince >= 0.3) {
      this.reset();
      return "ready";
    }
    if (time - this.started >= 5) {
      this.reset();
      return "cancelled";
    }
    return "braking";
  }
};

// ../../../pikachu/browser/gate_observation.ts
var gateBusy = /* @__PURE__ */ new WeakMap();
var HoldState = class {
  constructor(height = 0.225) {
    this.height = height;
  }
  height;
  anchor = [0, 0, 0];
  yaw = 0;
  elapsed = 0;
  lastTime = -1;
  initial = true;
  wasStand = false;
  captured = false;
  reset() {
    this.elapsed = 0;
    this.lastTime = -1;
    this.initial = true;
    this.wasStand = false;
    this.captured = false;
  }
  compute(time, state, command) {
    if (!state.rootPos || !state.rootQuat) throw new Error("Standing needs the robot root pose");
    const stand = Math.hypot(command[0], command[1]) < 0.01 && Math.abs(command[2]) < 0.02;
    const entering = stand && !this.wasStand;
    if (entering || !stand) {
      this.elapsed = 0;
      this.captured = false;
    }
    if (this.lastTime >= 0 && stand && !entering) this.elapsed += Math.max(0, time - this.lastTime);
    if (!stand) this.initial = false;
    const forward = quatApply(state.rootQuat, [1, 0, 0]);
    const yaw = Math.atan2(forward[1], forward[0]);
    if (stand && !this.captured && (this.initial || this.elapsed >= 0.5 - 1e-6)) {
      this.anchor = [state.rootPos[0], state.rootPos[1], this.height];
      this.yaw = yaw;
      this.captured = true;
    }
    const valid = stand && this.captured && this.elapsed >= (this.initial ? 0.2 : 0.5) - 1e-6;
    this.wasStand = stand;
    this.lastTime = time;
    if (!valid) return new Float32Array(6);
    const dx = state.rootPos[0] - this.anchor[0], dy = state.rootPos[1] - this.anchor[1];
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return Float32Array.from([
      (c * dx + s * dy) / 0.01,
      (-s * dx + c * dy) / 0.01,
      (state.rootPos[2] - this.anchor[2]) / 5e-3,
      Math.sin(yaw - this.yaw),
      Math.cos(yaw - this.yaw),
      1
    ]);
  }
};
var V038StandHold = class extends ObservationBase {
  hold = new HoldState(Number(this.config.stand_height ?? 0.225));
  get size() {
    return 6;
  }
  reset() {
    this.hold.reset();
  }
  compute(state) {
    const context = this.runner.getContext();
    if (!context?.mjData || !context.commandManager) throw new Error("Standing needs a simulation");
    return this.hold.compute(context.mjData.time, state, context.commandManager.getCommand("twist"));
  }
};
var GateTwist = class extends ObservationBase {
  get size() {
    return 3;
  }
  compute() {
    const manager = this.runner.getContext()?.commandManager;
    if (!manager) throw new Error("Gate needs a command manager");
    if (gateBusy.get(this.runner)) return new Float32Array(3);
    const twist = manager.getCommand("twist");
    const crawl = manager.getCommand("posture")[0] < 0.5;
    const limit = this.config.pilot ? 0.5 : 0.3;
    return Float32Array.from(twist, (value) => crawl ? Math.max(-limit, Math.min(limit, value)) : value);
  }
};
var GateReference = class extends ObservationBase {
  target = 1;
  phase = 1;
  direction = 0;
  first = true;
  lastTime = -1;
  cached = new Float32Array(59);
  refOrigin = [0, 0, 0];
  robotOrigin = [0, 0, 0];
  delta = [1, 0, 0, 0];
  hold = new HoldState(Number(this.config.stand_height ?? 0.225));
  brake = new GateBrake();
  controlListener = null;
  get size() {
    return this.config.pilot ? 65 : 59;
  }
  ensureControlListener() {
    if (this.controlListener || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    this.controlListener = (ev) => {
      const detail = ev.detail;
      if (!detail) return;
      if (detail.action === "forceCrawl") {
        this.target = 0;
        this.phase = 0;
        this.direction = 0;
        this.brake.reset();
        gateBusy.delete(this.runner);
        const manager = this.runner.getContext()?.commandManager;
        if (manager) manager.setValue("posture:biped", 0);
      } else if (detail.action === "resetHold") {
        this.hold.reset();
      }
    };
    window.addEventListener("pikachu-gate-control", this.controlListener);
  }
  reset() {
    this.ensureControlListener();
    this.target = 1;
    this.phase = 1;
    this.direction = 0;
    this.first = true;
    this.lastTime = -1;
    this.cached = new Float32Array(59);
    this.hold.reset();
    this.brake.reset();
    gateBusy.delete(this.runner);
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new Event("pikachu-gate-reset"));
    }
  }
  compute(state) {
    this.ensureControlListener();
    const context = this.runner.getContext();
    if (!context?.mjData || !state.rootPos || !state.rootQuat) throw new Error("Gate needs the robot root state");
    const time = context.mjData.time;
    if (time === this.lastTime) return this.cached;
    this.lastTime = time;
    const requested = context.commandManager?.getCommand("posture");
    this.target = requested && requested[0] >= 0.5 ? 1 : 0;
    const braking = this.config.pilot ? this.brake.update(time, this.target, this.phase, state) : "ready";
    if (braking === "cancelled") {
      const revert = this.phase >= 0.5 ? 1 : 0;
      this.target = revert;
      context.commandManager.setValue("posture:biped", revert);
    }
    const nextClip = this.target > this.phase ? this.config.up : this.config.down;
    const limit = this.config.pilot ? 1 / Math.max(1, nextClip.joint_pos.length - 1) : 5e-3;
    const step = this.config.pilot && this.target > this.phase ? limit * Number(this.config.up_playback_speed ?? 1) : limit;
    const change = Math.max(-step, Math.min(step, this.target - this.phase));
    if (braking === "ready") this.phase = Math.max(0, Math.min(1, this.phase + change));
    const busy = Math.abs(this.target - this.phase) > 1e-6;
    gateBusy.set(this.runner, Boolean(this.config.pilot && busy));
    const dir = braking === "ready" && Math.abs(this.target - this.phase) > (this.config.pilot ? 1e-6 : 0.02) ? this.target > this.phase ? 1 : -1 : 0;
    const clip = dir === 1 ? this.config.up : this.config.down;
    const fraction = dir === 1 ? this.phase : 1 - this.phase;
    const frame = Math.max(0, Math.min(clip.joint_pos.length - 1, Math.round(fraction * (clip.joint_pos.length - 1))));
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent("pikachu-gate-progress", {
        detail: {
          target: this.target,
          phase: this.phase,
          stage: braking,
          direction: dir,
          frame,
          notice: braking === "cancelled" ? "\u673A\u5668\u4EBA\u672A\u505C\u7A33\uFF0C\u5DF2\u53D6\u6D88\u5207\u6362\u3002\u8BF7\u5148\u505C\u6B62\u79FB\u52A8\u3002" : void 0
        }
      }));
    }
    if ((dir !== 0 || braking !== "ready") && context.commandManager) {
      const twist = context.commandManager.getCommand("twist");
      if (Array.from(twist).some((value) => value !== 0)) {
        for (const axis of ["lin_vel_x", "lin_vel_y", "ang_vel_z"]) {
          context.commandManager.setValue(`twist:${axis}`, 0);
        }
      }
    }
    if (dir !== 0 && dir !== this.direction) {
      this.refOrigin = clip.anchor_pos[frame].slice();
      this.robotOrigin = Array.from(state.rootPos);
      this.delta = yawQuat(quatMultiply(state.rootQuat, quatInverse(clip.anchor_quat[frame])));
    }
    if (this.config.pilot && (dir === 1 || this.direction === 1 && dir === 0)) this.hold.reset();
    this.direction = dir;
    const originDiff = clip.anchor_pos[frame].map((v, i) => v - this.refOrigin[i]);
    const refPos = quatApply(this.delta, originDiff).map((v, i) => v + this.robotOrigin[i]);
    const refQuat = quatMultiply(this.delta, clip.anchor_quat[frame]);
    const posRel = quatApplyInv(state.rootQuat, refPos.map((v, i) => v - state.rootPos[i]));
    const oriRel = quatToRot6d(quatMultiply(quatInverse(state.rootQuat), refQuat));
    const out = new Float32Array(this.size);
    out.set([this.target, this.phase, this.first ? 1 : 0, dir]);
    out.set(clip.joint_pos[frame], 4);
    out.set(clip.joint_vel[frame], 27);
    out.set(posRel, 50);
    out.set(oriRel, 53);
    if (this.config.pilot) {
      out.set(this.hold.compute(time, state, context.commandManager.getCommand("twist")), 59);
    }
    if (new URLSearchParams(window.location.search).has("pikachu_debug")) {
      window.__pikachuGate = {
        time,
        phase: this.phase,
        target: this.target,
        direction: dir,
        stage: braking,
        rootLinVel: Array.from(state.rootLinVel ?? []),
        rootAngVel: Array.from(state.rootAngVel ?? []),
        rootPos: Array.from(state.rootPos),
        rootQuat: Array.from(state.rootQuat),
        frame,
        observation: Array.from(out)
      };
    }
    this.first = false;
    this.cached = out;
    return out;
  }
};

// src/.plugins-entry.ts
var observations = { GateReference, GateTwist, V038StandHold };
export {
  observations
};
