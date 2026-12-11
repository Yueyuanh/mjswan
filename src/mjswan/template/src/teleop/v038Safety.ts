import type { ControlStepContext } from '../engine/types';

export interface SafetyRule {
  key: SafetyRuleKey;
  label: string;
  warning: number;
  trip: number;
  hard: number;
  duration: number;
  unit: string;
  enabled: boolean;
}

export type SafetyRuleKey =
  | 'attitude'
  | 'gyro'
  | 'speed'
  | 'tracking'
  | 'effort'
  | 'joint_limit'
  | 'target_clip';

export type SafetyStageStatus = 'pending' | 'pass' | 'warning' | 'trip';

export interface SafetyEvent {
  step: number;
  timeS: number;
  rule: string;
  reason: string;
}

export interface SafetySnapshot {
  enabled: boolean;
  latched: boolean;
  damping: boolean;
  reason: string;
  ruleKey: string;
  mode: string;
  steps: number;
  stages: Record<'health' | 'imu' | 'motor' | 'output', SafetyStageStatus>;
  rules: SafetyRule[];
  values: Record<SafetyRuleKey, number>;
  peaks: Record<SafetyRuleKey, number>;
  worstJoint: Partial<Record<SafetyRuleKey, string>>;
  events: SafetyEvent[];
}

export interface SafetyConfigJson {
  rules?: Partial<Record<SafetyRuleKey, Partial<Omit<SafetyRule, 'key' | 'label' | 'unit'>>>>;
  biped_attitude?: Partial<Omit<SafetyRule, 'key' | 'label' | 'unit'>>;
  damping?: { protection_scale?: number };
  health?: { imu_quat_norm_tol?: number };
}

const DEFAULT_RULES: Record<SafetyRuleKey, SafetyRule> = {
  attitude: { key: 'attitude', label: '姿态偏差', warning: 25, trip: 45, hard: 70, duration: 0.12, unit: '°', enabled: true },
  gyro: { key: 'gyro', label: '机身角速度', warning: 4, trip: 7, hard: 12, duration: 0.08, unit: 'rad/s', enabled: true },
  speed: { key: 'speed', label: '关节速度', warning: 12, trip: 20, hard: 30, duration: 0.06, unit: 'rad/s', enabled: true },
  tracking: { key: 'tracking', label: '目标跟踪误差', warning: 0.6, trip: 1.0, hard: 2.0, duration: 0.30, unit: 'rad', enabled: true },
  effort: { key: 'effort', label: '力矩占限值', warning: 0.85, trip: 0.98, hard: 1.05, duration: 0.50, unit: '×', enabled: true },
  joint_limit: { key: 'joint_limit', label: '实测越界', warning: 0.03, trip: 0.10, hard: 0.20, duration: 0.04, unit: 'rad', enabled: true },
  target_clip: { key: 'target_clip', label: '目标超机械范围', warning: 0.10, trip: 0.50, hard: 0.75, duration: 0.10, unit: 'rad', enabled: false },
};

const RULE_ORDER: SafetyRuleKey[] = [
  'attitude', 'gyro', 'speed', 'tracking', 'effort', 'joint_limit', 'target_clip',
];

function quatMul(a: ArrayLike<number>, b: ArrayLike<number>): [number, number, number, number] {
  const [aw, ax, ay, az] = [a[0], a[1], a[2], a[3]];
  const [bw, bx, by, bz] = [b[0], b[1], b[2], b[3]];
  return [
    aw * bw - ax * bx - ay * by - az * bz,
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
  ];
}

export function quatApplyInv(q: ArrayLike<number>, v: readonly [number, number, number]): [number, number, number] {
  const qw = q[0], qx = -q[1], qy = -q[2], qz = -q[3];
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx),
  ];
}

function vec3Norm(v: ArrayLike<number>): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function allFinite(a: ArrayLike<number>): boolean {
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i])) return false;
  }
  return true;
}

export class V038SafetySupervisor {
  public enabled = true;
  public latched = false;
  public damping = false;
  public reason = '';
  public ruleKey = '';
  public mode = 'starting';
  public steps = 0;

  private rules: Record<SafetyRuleKey, SafetyRule>;
  private defaultAttitudeRule: SafetyRule;
  private bipedAttitudeRule: SafetyRule;
  private protectionDampingScale: number;
  private elapsed: Record<SafetyRuleKey, number>;
  private values: Record<SafetyRuleKey, number>;
  private peaks: Record<SafetyRuleKey, number>;
  private worstJoint: Partial<Record<SafetyRuleKey, string>> = {};
  private stages: Record<'health' | 'imu' | 'motor' | 'output', SafetyStageStatus> = {
    health: 'pending',
    imu: 'pending',
    motor: 'pending',
    output: 'pending',
  };
  private events: SafetyEvent[] = [];
  private manualStop = false;
  private previousTarget: Float32Array | null = null;
  private imuQuatNormTol = 0.05;
  private jointNames: string[];
  private refQuatBiped: [number, number, number, number];
  private refQuatCrawl: [number, number, number, number];
  private refQuatsDown: ReadonlyArray<readonly [number, number, number, number]>;
  private refQuatsUp: ReadonlyArray<readonly [number, number, number, number]>;
  private lastCtx: ControlStepContext | null = null;

  constructor(
    jointNames: string[],
    refQuatBiped: number[],
    refQuatCrawl: number[],
    cfg?: SafetyConfigJson,
    refQuatsDown?: number[][],
    refQuatsUp?: number[][],
  ) {
    this.jointNames = jointNames;
    this.refQuatBiped = [refQuatBiped[0], refQuatBiped[1], refQuatBiped[2], refQuatBiped[3]];
    this.refQuatCrawl = [refQuatCrawl[0], refQuatCrawl[1], refQuatCrawl[2], refQuatCrawl[3]];
    this.refQuatsDown = (refQuatsDown ?? []).map((q) => [q[0], q[1], q[2], q[3]] as const);
    this.refQuatsUp = (refQuatsUp ?? []).map((q) => [q[0], q[1], q[2], q[3]] as const);
    this.rules = {} as Record<SafetyRuleKey, SafetyRule>;
    for (const key of RULE_ORDER) {
      const base = DEFAULT_RULES[key];
      const override = cfg?.rules?.[key];
      this.rules[key] = { ...base, ...(override ?? {}), key, label: base.label, unit: base.unit };
    }
    this.defaultAttitudeRule = this.rules.attitude;
    this.bipedAttitudeRule = {
      ...DEFAULT_RULES.attitude, warning: 12, trip: 15, ...(cfg?.biped_attitude ?? {}),
    };
    const dampingScale = cfg?.damping?.protection_scale ?? 1.5;
    this.protectionDampingScale = Number.isFinite(dampingScale) && dampingScale >= 1 ? dampingScale : 1.5;
    if (cfg?.health?.imu_quat_norm_tol && cfg.health.imu_quat_norm_tol > 0) {
      this.imuQuatNormTol = cfg.health.imu_quat_norm_tol;
    }
    this.elapsed = this.zeroRuleMap();
    this.values = this.zeroRuleMap();
    this.peaks = this.zeroRuleMap();
  }

  private zeroRuleMap(): Record<SafetyRuleKey, number> {
    return { attitude: 0, gyro: 0, speed: 0, tracking: 0, effort: 0, joint_limit: 0, target_clip: 0 };
  }

  public setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.elapsed = this.zeroRuleMap();
  }

  public requestManualDamping(): void {
    this.manualStop = true;
    this.trip('人工请求阻尼', 'manual');
    this.applyDamping();
  }

  public enterShutdownDamping(): void {
    this.applyDamping();
  }

  public restoreActuatorGains(): void {
    this.lastCtx?.setActuatorDamping(false);
    this.damping = false;
    this.previousTarget = null;
  }

  public releaseLatchForRecovery(): void {
    this.lastCtx?.setActuatorDamping(false);
    this.latched = false;
    this.reason = '';
    this.ruleKey = '';
    this.elapsed = this.zeroRuleMap();
    this.damping = false;
    this.manualStop = false;
    this.previousTarget = null;
    this.stages = { health: 'pending', imu: 'pending', motor: 'pending', output: 'pending' };
  }

  public restart(): void {
    this.lastCtx?.setActuatorDamping(false);
    this.latched = false;
    this.reason = '';
    this.ruleKey = '';
    this.damping = false;
    this.manualStop = false;
    this.previousTarget = null;
    this.mode = 'starting';
    this.steps = 0;
    this.elapsed = this.zeroRuleMap();
    this.values = this.zeroRuleMap();
    this.peaks = this.zeroRuleMap();
    this.worstJoint = {};
    this.events = [];
    this.stages = { health: 'pending', imu: 'pending', motor: 'pending', output: 'pending' };
  }

  public trip(reason: string, ruleKey = 'health', dt = 0.02): void {
    if (this.latched) return;
    this.latched = true;
    this.reason = reason;
    this.ruleKey = ruleKey;
    this.events.push({ step: this.steps, timeS: this.steps * dt, rule: ruleKey, reason });
    if (this.events.length > 32) this.events.shift();
  }

  private applyDamping(): void {
    this.lastCtx?.setActuatorDamping(true, this.latched ? this.protectionDampingScale : 1);
    this.damping = true;
  }

  private checkRules(subset: Partial<Record<SafetyRuleKey, number>>, dt: number, active: boolean): void {
    for (const [k, value] of Object.entries(subset) as Array<[SafetyRuleKey, number]>) {
      this.values[k] = value;
      const rule = this.rules[k];
      if (!Number.isFinite(value)) {
        if (active && rule.enabled) this.trip(`${k}: nonfinite`, k, dt);
        continue;
      }
      if (value > this.peaks[k]) this.peaks[k] = value;
      if (!rule.enabled) {
        this.elapsed[k] = 0;
        continue;
      }
      this.elapsed[k] = value >= rule.trip ? this.elapsed[k] + dt : 0;
      if (active && (value >= rule.hard || this.elapsed[k] + 1e-9 >= rule.duration)) {
        this.trip(`${rule.label} ${value.toFixed(3)}${rule.unit}`, k, dt);
      }
    }
  }

  /** Run pre-policy safety evaluation. Returns true if latched (caller should check auto-recovery or damp). */
  public evaluatePreStep(
    ctx: ControlStepContext,
    mode: string,
    suppressAttitudeTrip: boolean,
    transitionFrame = 0,
  ): boolean {
    const attitudeRule = mode === 'biped' ? this.bipedAttitudeRule : this.defaultAttitudeRule;
    if (this.rules.attitude !== attitudeRule) {
      this.rules.attitude = attitudeRule;
      this.elapsed.attitude = 0;
    }
    this.lastCtx = ctx;
    this.mode = mode;
    this.steps += 1;
    this.stages = { health: 'pending', imu: 'pending', motor: 'pending', output: 'pending' };

    const { dt, jointPos: q, jointVel: dq, imuQuat, imuAngVel, imuMountQuat, jointLimitsLo, jointLimitsHi, actuatorForce, actuatorForceLimit } = ctx;
    const gravity = quatApplyInv(imuQuat, [0, 0, -1]);
    let refQuat: readonly [number, number, number, number];
    if (mode === 'transition_down' && this.refQuatsDown.length > 0) {
      const idx = Math.max(0, Math.min(this.refQuatsDown.length - 1, Math.round(transitionFrame)));
      refQuat = this.refQuatsDown[idx];
    } else if (mode === 'transition_up' && this.refQuatsUp.length > 0) {
      const idx = Math.max(0, Math.min(this.refQuatsUp.length - 1, Math.round(transitionFrame)));
      refQuat = this.refQuatsUp[idx];
    } else {
      const isBipedRef = mode === 'biped' || mode === 'motion_biped' || mode === 'biped_idle';
      refQuat = isBipedRef ? this.refQuatBiped : this.refQuatCrawl;
    }
    const refGravity = quatApplyInv(quatMul(refQuat, imuMountQuat), [0, 0, -1]);

    if (this.manualStop) {
      this.trip('人工请求阻尼', 'manual', dt);
    }

    const qNorm = Math.hypot(imuQuat[0], imuQuat[1], imuQuat[2], imuQuat[3]);
    if (!allFinite(imuQuat) || Math.abs(qNorm - 1) >= this.imuQuatNormTol) {
      this.stages.health = 'trip';
      if (this.enabled) this.trip('IMU 四元数无效', 'health', dt);
    }
    if (
      !allFinite(q) || !allFinite(dq) || !allFinite(gravity) ||
      !allFinite(imuAngVel) || !allFinite(actuatorForce) || !allFinite(refGravity)
    ) {
      this.stages.health = 'trip';
      if (this.enabled) this.trip('IMU / 电机反馈 / 参考含 NaN 或 Inf', 'health', dt);
    }
    if (this.stages.health !== 'trip') this.stages.health = 'pass';

    const gNorm = Math.max(vec3Norm(gravity), 1e-8);
    const rNorm = Math.max(vec3Norm(refGravity), 1e-8);
    const dot = Math.max(-1, Math.min(1,
      (gravity[0] * refGravity[0] + gravity[1] * refGravity[1] + gravity[2] * refGravity[2]) / (gNorm * rNorm),
    ));
    const attitude = (Math.acos(dot) * 180) / Math.PI;
    const gyro = vec3Norm(imuAngVel);

    let speed = 0, speedIdx = 0;
    let effort = 0;
    let jointLimit = 0, limitIdx = 0;
    let tracking = 0, trackIdx = 0;
    for (let i = 0; i < q.length; i++) {
      const s = Math.abs(dq[i]);
      if (s > speed) { speed = s; speedIdx = i; }
      const ef = Math.abs(actuatorForce[i]) / Math.max(actuatorForceLimit[i], 1e-6);
      if (ef > effort) effort = ef;
      const lim = Math.max(0, jointLimitsLo[i] - q[i], q[i] - jointLimitsHi[i]);
      if (lim > jointLimit) { jointLimit = lim; limitIdx = i; }
      if (this.previousTarget && i < this.previousTarget.length) {
        const tr = Math.abs(q[i] - this.previousTarget[i]);
        if (tr > tracking) { tracking = tr; trackIdx = i; }
      }
    }
    this.worstJoint.speed = this.jointNames[speedIdx] ?? `j${speedIdx}`;
    this.worstJoint.tracking = this.jointNames[trackIdx] ?? `j${trackIdx}`;
    this.worstJoint.joint_limit = this.jointNames[limitIdx] ?? `j${limitIdx}`;

    const vals: Record<Exclude<SafetyRuleKey, 'target_clip'>, number> = {
      attitude, gyro, speed, effort, joint_limit: jointLimit, tracking,
    };

    if (suppressAttitudeTrip) {
      this.checkRules(
        { attitude, gyro, speed, tracking, effort },
        dt,
        false,
      );
      this.checkRules({ joint_limit: jointLimit }, dt, this.enabled && !this.latched);
    } else {
      this.checkRules(vals, dt, this.enabled && !this.latched);
    }

    const stageOf = (keys: SafetyRuleKey[]): SafetyStageStatus => {
      if (keys.some((k) => !Number.isFinite(this.values[k]) || this.values[k] >= this.rules[k].trip)) return 'trip';
      if (keys.some((k) => this.values[k] >= this.rules[k].warning)) return 'warning';
      return 'pass';
    };
    this.stages.imu = stageOf(['attitude', 'gyro']);
    this.stages.motor = stageOf(['speed', 'tracking', 'effort', 'joint_limit']);

    return this.latched;
  }

  /** Validate candidate joint target after policy runs. */
  public evaluateOutput(ctx: ControlStepContext, target: Float32Array): boolean {
    if (target.length !== ctx.jointPos.length || !allFinite(target)) {
      this.trip('候选动作维度错误 / NaN / Inf', 'output', ctx.dt);
      this.stages.output = 'trip';
      this.applyDamping();
      return false;
    }
    let clip = 0, clipIdx = 0;
    for (let i = 0; i < target.length; i++) {
      const clamped = Math.max(ctx.jointLimitsLo[i], Math.min(ctx.jointLimitsHi[i], target[i]));
      const ex = Math.abs(target[i] - clamped);
      if (ex > clip) { clip = ex; clipIdx = i; }
    }
    this.checkRules({ target_clip: clip }, ctx.dt, false);
    this.worstJoint.target_clip = this.jointNames[clipIdx] ?? `j${clipIdx}`;
    this.stages.output = 'pass';
    this.previousTarget = new Float32Array(target);
    return true;
  }

  public enforceDamping(): void {
    this.applyDamping();
    if (this.ruleKey === 'health') this.stages.health = 'trip';
    if (this.ruleKey === 'output' || this.ruleKey === 'target_clip') this.stages.output = 'trip';
  }

  public snapshot(): SafetySnapshot {
    return {
      enabled: this.enabled,
      latched: this.latched,
      damping: this.damping,
      reason: this.reason,
      ruleKey: this.ruleKey,
      mode: this.mode,
      steps: this.steps,
      stages: { ...this.stages },
      rules: RULE_ORDER.map((k) => ({ ...this.rules[k] })),
      values: { ...this.values },
      peaks: { ...this.peaks },
      worstJoint: { ...this.worstJoint },
      events: this.events.slice(-8),
    };
  }
}
