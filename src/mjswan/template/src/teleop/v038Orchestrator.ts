import type * as Ort from 'onnxruntime-web/wasm';
import { fetchWithProgress, type DownloadUpdate } from '../loading_progress';
import { loadOrt } from '../core/onnx/ortEnv';
import { queueOrtRun } from '../core/onnx/runQueue';
import type { ControlStepContext, ControlStepHook } from '../engine/types';
import {
  V038SafetySupervisor,
  quatApplyInv,
  type SafetyConfigJson,
  type SafetySnapshot,
} from './v038Safety';

export interface SkillInfo {
  readonly group: 'biped' | 'crawl' | 'getup_getdown';
  readonly index: number;
  readonly code: string;
  readonly name: string;
  readonly labelZh: string;
  readonly clipSteps: number;
  readonly autoIdleSafe: boolean;
  readonly endsProne: boolean;
  readonly disabled: boolean;
}

export const BIPED_SKILLS: readonly SkillInfo[] = [
  { group: 'biped', index: 0, code: 'biped:01', name: 'stand_idle', labelZh: '站立待机', clipSteps: 449, autoIdleSafe: true, endsProne: false, disabled: false },
  { group: 'biped', index: 1, code: 'biped:02', name: 'stand_happy', labelZh: '开心晃动', clipSteps: 349, autoIdleSafe: true, endsProne: false, disabled: false },
  { group: 'biped', index: 2, code: 'biped:03', name: 'stand_curious', labelZh: '好奇歪头', clipSteps: 374, autoIdleSafe: true, endsProne: false, disabled: false },
  { group: 'biped', index: 3, code: 'biped:04', name: 'stand_look_around', labelZh: '左右张望', clipSteps: 499, autoIdleSafe: true, endsProne: false, disabled: false },
  { group: 'biped', index: 4, code: 'biped:05', name: 'stand_sway', labelZh: '轻快摇摆', clipSteps: 499, autoIdleSafe: true, endsProne: false, disabled: false },
  { group: 'biped', index: 5, code: 'biped:06', name: 'stand_wave', labelZh: '挥手打招呼', clipSteps: 349, autoIdleSafe: true, endsProne: false, disabled: false },
];

export const CRAWL_SKILLS: readonly SkillInfo[] = [
  { group: 'crawl', index: 0, code: 'crawl:01', name: 'crawl_idle', labelZh: '四足待机', clipSteps: 449, autoIdleSafe: true, endsProne: false, disabled: false },
  { group: 'crawl', index: 1, code: 'crawl:02', name: 'crawl_rhythm', labelZh: '四足律动', clipSteps: 499, autoIdleSafe: true, endsProne: false, disabled: false },
  { group: 'crawl', index: 2, code: 'crawl:03', name: 'crawl_stretch', labelZh: '四足伸懒腰', clipSteps: 699, autoIdleSafe: false, endsProne: false, disabled: true },
  { group: 'crawl', index: 3, code: 'crawl:04', name: 'crawl_to_prone', labelZh: '四足趴下', clipSteps: 299, autoIdleSafe: true, endsProne: false, disabled: false },
  { group: 'crawl', index: 4, code: 'crawl:05', name: 'prone_idle', labelZh: '趴卧休息', clipSteps: 599, autoIdleSafe: true, endsProne: false, disabled: false },
  { group: 'crawl', index: 5, code: 'crawl:06', name: 'prone_to_crawl', labelZh: '趴卧撑起', clipSteps: 249, autoIdleSafe: true, endsProne: false, disabled: false },
];

export const GETUP_GETDOWN_SKILLS: readonly SkillInfo[] = [
  { group: 'getup_getdown', index: 0, code: 'power:getup', name: 'getup', labelZh: '开机起身', clipSteps: 225, autoIdleSafe: false, endsProne: false, disabled: false },
  { group: 'getup_getdown', index: 1, code: 'power:getdown', name: 'getdown', labelZh: '关机趴下', clipSteps: 424, autoIdleSafe: false, endsProne: true, disabled: false },
];

export type FsmStateId =
  | 'BIPED'
  | 'BIPED_IDLE'
  | 'BIPED_MOTION'
  | 'TRANSITION_DOWN'
  | 'CRAWL'
  | 'CRAWL_IDLE'
  | 'CRAWL_MOTION'
  | 'TRANSITION_UP'
  | 'SAFETY_DAMPED'
  | 'RECOVERY'
  | 'GETUP'
  | 'GETDOWN'
  | 'PRONE'
  | 'SHUTDOWN';

export const STATE_LABELS_ZH: Record<FsmStateId, string> = {
  BIPED: '双足步态',
  BIPED_IDLE: '双足待机',
  BIPED_MOTION: '双足表演',
  TRANSITION_DOWN: '直立→四足',
  CRAWL: '四足步态',
  CRAWL_IDLE: '四足待机',
  CRAWL_MOTION: '四足表演',
  TRANSITION_UP: '四足→直立',
  SAFETY_DAMPED: '急停阻尼',
  RECOVERY: '倒地恢复',
  GETUP: '趴卧起身',
  GETDOWN: '关机趴下',
  PRONE: '趴卧稳态',
  SHUTDOWN: '关机无力',
};

export interface FsmSnapshot {
  state: FsmStateId;
  stateLabel: string;
  lastTransition: string;
  note: string;
  activeSkillCode: string;
  activeSkillLabel: string;
  progress: number | null;
  autoIdle: boolean;
  inCooldown: boolean;
  idleRemaining: number | null;
  idleThreshold: number;
  autoRecovery: boolean;
  settleElapsed: number;
  settleTarget: number;
  blending: boolean;
  ready: boolean;
  loadError: string | null;
}

export interface V038ControllerSnapshot {
  fsm: FsmSnapshot;
  safety: SafetySnapshot;
}

interface OrchestratorConfigJson {
  joint_names: string[];
  limp_prone_joint_pos: number[];
  crawl_joint_pos: number[];
  ref_quat_biped: number[];
  ref_quat_crawl: number[];
  ref_quats_down?: number[][];
  ref_quats_up?: number[][];
  transitions?: {
    gate?: { handoff_blend_steps?: number };
    transitions?: Record<string, number>;
    standup_realign?: { enabled?: boolean; vx?: number; duration_s?: number; apply_on_crawl_only?: boolean };
    posture_settle?: { min_s?: number; stable_s?: number; timeout_s?: number; max_lin_vel?: number; max_ang_vel?: number };
    recovery_getup?: {
      recovery_min_s?: number;
      recovery_max_s?: number;
      getup_min_s?: number;
      getup_max_s?: number;
      getup_head_center_enabled?: boolean;
      getup_head_roll_limit_rad?: number;
      getup_head_yaw_limit_rad?: number;
      getup_head_pitch_min_rad?: number;
      getup_head_pitch_max_rad?: number;
    };
    idle?: { idle_trigger_s?: number; idle_cooldown_s?: number };
  };
  safety?: SafetyConfigJson & {
    auto_recovery?: { enabled?: boolean; settle_s?: number; max_ang_vel?: number; max_lin_vel?: number };
  };
  extended_models: Record<'recovery' | 'getup' | 'motion_biped' | 'motion_crawl' | 'getup_getdown', string>;
}

interface ResolvedConfig {
  autoIdleEnabled: boolean;
  idleTriggerS: number;
  idleCooldownS: number;
  bipedWalkToIdleSettleS: number;
  crawlWalkToIdleSettleS: number;
  autoRecoveryEnabled: boolean;
  autoRecoverySettleS: number;
  autoRecoveryMaxAngVel: number;
  autoRecoveryMaxLinVel: number;
  velocityPreemptEps: number;
  motionEnterBlendSteps: number;
  motionExitBlendSteps: number;
  motionPreemptBlendSteps: number;
  handoffBlendSteps: number;
  recoveryToGetupBlendSteps: number;
  getupToCrawlBlendSteps: number;
  getdownEnterBlendSteps: number;
  maxBlendVelRadS: number;
  getupHeadCenterEnabled: boolean;
  getupHeadRollLimitRad: number;
  getupHeadYawLimitRad: number;
  getupHeadPitchMinRad: number;
  getupHeadPitchMaxRad: number;
  postureSwitchSettleMinS: number;
  postureSwitchSettleStableS: number;
  postureSwitchSettleTimeoutS: number;
  postureSwitchMaxLinVel: number;
  postureSwitchMaxAngVel: number;
  recoveryMinS: number;
  recoveryMaxS: number;
  proneSettleS: number;
  getupMinS: number;
  getupMaxS: number;
  getupRealignEnabled: boolean;
  getupRealignVx: number;
  getupRealignDurationS: number;
  getupRealignApplyOnCrawlOnly: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothBlend(from: Float32Array, target: Float32Array, step: number, total: number): Float32Array {
  if (total <= 0) return new Float32Array(target);
  const s = clamp(step, 0, total) / total;
  const w = 0.5 * (1 - Math.cos(Math.PI * s));
  const out = new Float32Array(target.length);
  for (let i = 0; i < target.length; i++) {
    out[i] = from[i] * (1 - w) + target[i] * w;
  }
  return out;
}

class SmoothPostureController {
  private filtered: Float32Array;
  private lastRaw: Float32Array;
  public elapsedS = 0;
  private readonly inName: string;
  private readonly outName: string;

  constructor(
    private readonly session: Ort.InferenceSession,
    private readonly ort: typeof Ort,
    private readonly defaultPos: Float32Array,
    private readonly durationS: number,
    private readonly timeConstantS: number,
    private readonly maxVelRadS: number,
  ) {
    this.inName = session.inputNames[0];
    this.outName = session.outputNames[0];
    this.filtered = new Float32Array(defaultPos);
    this.lastRaw = new Float32Array(defaultPos.length);
  }

  get progress(): number {
    return clamp(this.elapsedS / Math.max(this.durationS, 1e-6), 0, 1);
  }

  start(currentQ: Float32Array): void {
    this.filtered = new Float32Array(currentQ);
    this.lastRaw.fill(0);
    this.elapsedS = 0;
  }

  getFiltered(): Float32Array {
    return this.filtered;
  }

  async step(
    q: Float32Array,
    qd: Float32Array,
    projG: readonly [number, number, number],
    angVelB: Float32Array,
    loLim: Float32Array,
    hiLim: Float32Array,
    dt: number,
  ): Promise<Float32Array> {
    const n = this.defaultPos.length;
    const phase = clamp(this.elapsedS / Math.max(this.durationS, 1e-6), 0, 1);
    const isHold = phase >= 1 ? 1 : 0;
    const obs = new Float32Array(2 + 3 + 3 + n * 4);
    let o = 0;
    obs[o++] = phase;
    obs[o++] = isHold;
    obs[o++] = projG[0]; obs[o++] = projG[1]; obs[o++] = projG[2];
    obs[o++] = angVelB[0]; obs[o++] = angVelB[1]; obs[o++] = angVelB[2];
    for (let i = 0; i < n; i++) obs[o++] = q[i] - this.defaultPos[i];
    for (let i = 0; i < n; i++) obs[o++] = qd[i];
    for (let i = 0; i < n; i++) obs[o++] = this.filtered[i] - this.defaultPos[i];
    for (let i = 0; i < n; i++) obs[o++] = this.lastRaw[i];

    const tensor = new this.ort.Tensor('float32', obs, [1, obs.length]);
    const res = await queueOrtRun(() => this.session.run({ [this.inName]: tensor }));
    const raw = res[this.outName].data as Float32Array;
    this.lastRaw.set(raw);

    const alpha = 1 - Math.exp(-dt / Math.max(this.timeConstantS, 1e-6));
    const maxDelta = this.maxVelRadS * dt;
    for (let i = 0; i < n; i++) {
      const lo = loLim[i] + 0.005;
      const hi = hiLim[i] - 0.005;
      const desired = clamp(raw[i] + this.defaultPos[i], lo, hi);
      const ema = this.filtered[i] + alpha * (desired - this.filtered[i]);
      this.filtered[i] = clamp(clamp(ema, this.filtered[i] - maxDelta, this.filtered[i] + maxDelta), lo, hi);
    }
    this.elapsedS += dt;
    return new Float32Array(this.filtered);
  }
}

class DistilledMotionController {
  private skillIdx = 0;
  private stepIdx = 0;
  private lastAbsTarget: Float32Array;
  private readonly inName: string;
  private readonly outName: string;

  constructor(
    private readonly session: Ort.InferenceSession,
    private readonly ort: typeof Ort,
    private readonly skills: readonly SkillInfo[],
    nJoints: number,
  ) {
    this.inName = session.inputNames[0];
    this.outName = session.outputNames[0];
    this.lastAbsTarget = new Float32Array(nJoints);
  }

  get activeSkill(): SkillInfo {
    return this.skills[this.skillIdx];
  }

  get finished(): boolean {
    return this.stepIdx >= this.activeSkill.clipSteps;
  }

  get progress(): number {
    return clamp(this.stepIdx / Math.max(this.activeSkill.clipSteps - 1, 1), 0, 1);
  }

  getLastAbsTarget(): Float32Array {
    return this.lastAbsTarget;
  }

  start(skillIdx: number, currentQ: Float32Array): SkillInfo {
    this.skillIdx = clamp(skillIdx, 0, this.skills.length - 1);
    this.stepIdx = 0;
    this.lastAbsTarget = new Float32Array(currentQ);
    return this.activeSkill;
  }

  async step(
    q: Float32Array,
    qd: Float32Array,
    projG: readonly [number, number, number],
    angVelB: Float32Array,
  ): Promise<Float32Array> {
    const skill = this.activeSkill;
    const p = clamp(this.stepIdx / Math.max(skill.clipSteps - 1, 1), 0, 1);
    const twoPi = 2 * Math.PI;
    const nSkills = this.skills.length;
    const n = q.length;
    const obs = new Float32Array(nSkills + 7 + 3 + 3 + n * 3);
    obs[this.skillIdx] = 1;
    let o = nSkills;
    obs[o++] = p;
    obs[o++] = Math.sin(twoPi * p);
    obs[o++] = Math.cos(twoPi * p);
    obs[o++] = Math.sin(2 * twoPi * p);
    obs[o++] = Math.cos(2 * twoPi * p);
    obs[o++] = Math.sin(4 * twoPi * p);
    obs[o++] = Math.cos(4 * twoPi * p);
    obs[o++] = projG[0]; obs[o++] = projG[1]; obs[o++] = projG[2];
    obs[o++] = angVelB[0]; obs[o++] = angVelB[1]; obs[o++] = angVelB[2];
    obs.set(q, o); o += n;
    obs.set(qd, o); o += n;
    obs.set(this.lastAbsTarget, o);

    const tensor = new this.ort.Tensor('float32', obs, [1, obs.length]);
    const res = await queueOrtRun(() => this.session.run({ [this.inName]: tensor }));
    const out = new Float32Array(res[this.outName].data as Float32Array);
    this.lastAbsTarget.set(out);
    this.stepIdx += 1;
    return out;
  }
}

type OverrideMode =
  | null
  | 'biped_idle'
  | 'crawl_idle'
  | 'motion_biped'
  | 'motion_crawl'
  | 'recovery'
  | 'getup'
  | 'startup_getup'
  | 'getdown'
  | 'prone'
  | 'shutdown';

function dispatchGateControl(action: 'forceCrawl' | 'resetHold'): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('pikachu-gate-control', { detail: { action } }));
  }
}

export class V038PilotController implements ControlStepHook {
  public readonly safety: V038SafetySupervisor;
  private readonly cfg: ResolvedConfig;
  private readonly jointIdx: Record<string, number>;
  private readonly headPitchIdx: number;
  private readonly headRollIdx: number;
  private readonly headYawIdx: number;

  private recoveryCtrl: SmoothPostureController | null = null;
  private getupCtrl: SmoothPostureController | null = null;
  private motionBipedCtrl: DistilledMotionController | null = null;
  private motionCrawlCtrl: DistilledMotionController | null = null;
  private getupGetdownCtrl: DistilledMotionController | null = null;
  private ready = false;
  private loadError: string | null = null;
  private disposed = false;

  private override: OverrideMode = null;
  private recoveryChainGetup = true;
  private recoveryStartupTarget: 'biped' | 'crawl' | null = null;
  private startupChainUp = false;
  private pendingShutdown = false;
  private shutdownSettleElapsedS = 0;
  private shutdownSettleStableS = 0;
  private proneHoldTarget: Float32Array | null = null;
  private proneSettleElapsedS = 0;
  private proneNextGetup: 'getup' | 'startup_crawl' | 'startup_biped' | null = null;
  private realignRemainingS = 0;
  private realignStopPending = false;
  private bipedStopStableS = 0;
  private crawlStopStableS = 0;
  private idleElapsedS = 0;
  private inCooldown = false;
  private lastAutoSkill: Record<string, number> = {};
  private settleElapsedS = 0;
  private deferredPostureTarget: 'biped' | 'quad' | null = null;
  private postureSettleElapsedS = 0;
  private postureSettleStableS = 0;

  private blendFrom: Float32Array | null = null;
  private blendTotal = 0;
  private blendLeft = 0;
  private lastApplied: Float32Array | null = null;
  private lastQ: Float32Array | null = null;
  private lastCtx: ControlStepContext | null = null;

  private gatePhase = 1;
  private gateTarget = 1;
  private gateStage = 'ready';
  private gateFrame = 0;
  private lastPostureCmd = 1;
  private gateListener: ((e: Event) => void) | null = null;

  private fsmState: FsmStateId = 'BIPED';
  private lastTransition = '';
  private eventNote = '正在加载 V038 扩展模型…';
  private activeSkillCode = '';
  private activeSkillLabel = '';
  private enteredInitialIdle = false;

  private listeners = new Set<(snap: V038ControllerSnapshot) => void>();
  private lastNotifyMs = 0;
  private sessions: Ort.InferenceSession[] = [];
  private readonly modelDownloads = new AbortController();

  private constructor(
    configJson: OrchestratorConfigJson,
    private readonly onExternalReset?: () => void,
  ) {
    const tr = configJson.transitions?.transitions ?? {};
    const realign = configJson.transitions?.standup_realign ?? {};
    const settle = configJson.transitions?.posture_settle ?? {};
    const rg = configJson.transitions?.recovery_getup ?? {};
    const idle = configJson.transitions?.idle ?? {};
    const autoRec = configJson.safety?.auto_recovery ?? {};

    this.cfg = {
      autoIdleEnabled: true,
      idleTriggerS: idle.idle_trigger_s ?? 3.0,
      idleCooldownS: idle.idle_cooldown_s ?? 3.0,
      bipedWalkToIdleSettleS: 0.4,
      crawlWalkToIdleSettleS: 0.4,
      autoRecoveryEnabled: autoRec.enabled ?? true,
      autoRecoverySettleS: autoRec.settle_s ?? 0.8,
      autoRecoveryMaxAngVel: autoRec.max_ang_vel ?? 0.45,
      autoRecoveryMaxLinVel: autoRec.max_lin_vel ?? 0.20,
      velocityPreemptEps: 0.01,
      motionEnterBlendSteps: tr.motion_enter_blend_steps ?? 50,
      motionExitBlendSteps: tr.motion_exit_blend_steps ?? 50,
      motionPreemptBlendSteps: tr.motion_preempt_blend_steps ?? 16,
      handoffBlendSteps: configJson.transitions?.gate?.handoff_blend_steps ?? 15,
      recoveryToGetupBlendSteps: tr.recovery_to_getup_blend_steps ?? 15,
      getupToCrawlBlendSteps: tr.getup_to_crawl_blend_steps ?? 20,
      getdownEnterBlendSteps: tr.getdown_enter_blend_steps ?? 20,
      maxBlendVelRadS: tr.max_blend_vel_rad_s ?? 3.2,
      getupHeadCenterEnabled: rg.getup_head_center_enabled ?? true,
      getupHeadRollLimitRad: rg.getup_head_roll_limit_rad ?? 0.08,
      getupHeadYawLimitRad: rg.getup_head_yaw_limit_rad ?? 0.10,
      getupHeadPitchMinRad: rg.getup_head_pitch_min_rad ?? -0.65,
      getupHeadPitchMaxRad: rg.getup_head_pitch_max_rad ?? 0.15,
      postureSwitchSettleMinS: settle.min_s ?? 0.60,
      postureSwitchSettleStableS: settle.stable_s ?? 0.30,
      postureSwitchSettleTimeoutS: settle.timeout_s ?? 2.0,
      postureSwitchMaxLinVel: settle.max_lin_vel ?? 0.10,
      postureSwitchMaxAngVel: settle.max_ang_vel ?? 0.40,
      recoveryMinS: rg.recovery_min_s ?? 4.0,
      recoveryMaxS: rg.recovery_max_s ?? 5.0,
      proneSettleS: 0.40,
      getupMinS: rg.getup_min_s ?? 3.5,
      getupMaxS: rg.getup_max_s ?? 4.5,
      getupRealignEnabled: realign.enabled ?? true,
      getupRealignVx: realign.vx ?? 0.05,
      getupRealignDurationS: realign.duration_s ?? 1.0,
      getupRealignApplyOnCrawlOnly: realign.apply_on_crawl_only ?? true,
    };

    this.jointIdx = {};
    configJson.joint_names.forEach((name, idx) => { this.jointIdx[name] = idx; });
    this.headPitchIdx = this.jointIdx.head_pitch_joint ?? 18;
    this.headRollIdx = this.jointIdx.head_roll_joint ?? 19;
    this.headYawIdx = this.jointIdx.head_yaw_joint ?? 20;

    this.safety = new V038SafetySupervisor(
      configJson.joint_names,
      configJson.ref_quat_biped,
      configJson.ref_quat_crawl,
      configJson.safety,
      configJson.ref_quats_down,
      configJson.ref_quats_up,
    );

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      this.gateListener = (ev: Event) => {
        const d = (ev as CustomEvent<{ target: number; phase: number; stage?: string; frame?: number }>).detail;
        if (!d) return;
        this.gateTarget = d.target;
        this.gatePhase = d.phase;
        this.gateStage = d.stage ?? 'ready';
        if (typeof d.frame === 'number') this.gateFrame = d.frame;
      };
      window.addEventListener('pikachu-gate-progress', this.gateListener);
    }
  }

  public static async create(baseUrl: string, onExternalReset?: () => void,
    onDownload?: (update: DownloadUpdate) => void): Promise<V038PilotController> {
    const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const resp = await fetch(`${cleanBase}v038_pilot/orchestrator_config.json`);
    if (!resp.ok) throw new Error(`Failed to load orchestrator_config.json (${resp.status})`);
    const cfgJson = (await resp.json()) as OrchestratorConfigJson;
    const ctrl = new V038PilotController(cfgJson, onExternalReset);
    void ctrl.loadModels(cleanBase, cfgJson, onDownload);
    return ctrl;
  }

  private async loadModels(baseUrl: string, cfgJson: OrchestratorConfigJson,
    onDownload?: (update: DownloadUpdate) => void): Promise<void> {
    let failed = false;
    try {
      const ort = await loadOrt();
      const loadSession = async (rel: string): Promise<Ort.InferenceSession> => {
        const buf = await fetchWithProgress(`${baseUrl}${rel}`, onDownload, { signal: this.modelDownloads.signal });
        const session = await queueOrtRun(async () => {
          if (this.disposed || failed) throw new Error('Model loading cancelled');
          return ort.InferenceSession.create(buf, { executionProviders: ['wasm'] });
        });
        if (this.disposed || failed) {
          await queueOrtRun(() => session.release());
          throw new Error('Model loading cancelled');
        }
        this.sessions.push(session);
        return session;
      };
      const [recS, getupS, bipedS, crawlS, powerS] = await Promise.all([
        loadSession(cfgJson.extended_models.recovery),
        loadSession(cfgJson.extended_models.getup),
        loadSession(cfgJson.extended_models.motion_biped),
        loadSession(cfgJson.extended_models.motion_crawl),
        loadSession(cfgJson.extended_models.getup_getdown),
      ]);
      if (this.disposed) {
        this.releaseSessions();
        return;
      }
      const n = cfgJson.joint_names.length;
      this.recoveryCtrl = new SmoothPostureController(
        recS, ort, Float32Array.from(cfgJson.limp_prone_joint_pos), 4.0, 0.14, 2.0,
      );
      this.getupCtrl = new SmoothPostureController(
        getupS, ort, Float32Array.from(cfgJson.crawl_joint_pos), 3.5, 0.16, 1.6,
      );
      this.motionBipedCtrl = new DistilledMotionController(bipedS, ort, BIPED_SKILLS, n);
      this.motionCrawlCtrl = new DistilledMotionController(crawlS, ort, CRAWL_SKILLS, n);
      this.getupGetdownCtrl = new DistilledMotionController(powerS, ort, GETUP_GETDOWN_SKILLS, n);
      this.ready = true;
      this.eventNote = '已就绪 · 闲置 3s 自动表演';
      this.notify(true);
    } catch (err) {
      failed = true;
      this.modelDownloads.abort();
      this.releaseSessions();
      if (this.disposed) return;
      this.loadError = String(err);
      this.eventNote = `扩展模型加载失败: ${this.loadError}`;
      this.notify(true);
    }
  }

  private releaseSessions(): void {
    const stale = this.sessions;
    this.sessions = [];
    if (!stale.length) return;
    void queueOrtRun(async () => {
      for (const session of stale) {
        try { await session.release(); }
        catch (error) { console.warn('[V038] Session release failed:', error); }
      }
    });
  }

  public dispose(): void {
    this.publishPreparation(false);
    this.disposed = true;
    this.modelDownloads.abort();
    if (this.gateListener && typeof window !== 'undefined') {
      window.removeEventListener('pikachu-gate-progress', this.gateListener);
      this.gateListener = null;
    }
    this.listeners.clear();
    this.releaseSessions();
  }

  public subscribe(listener: (snap: V038ControllerSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => { this.listeners.delete(listener); };
  }

  private notify(force = false): void {
    if (this.listeners.size === 0) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - this.lastNotifyMs < 95) return;
    this.lastNotifyMs = now;
    const snap = this.snapshot();
    for (const l of this.listeners) l(snap);
  }

  public get currentState(): FsmStateId {
    return this.safety.latched ? 'SAFETY_DAMPED' : this.fsmState;
  }

  private get activeMode(): string {
    if (this.override === 'recovery') return 'recovery';
    if (this.override === 'getup' || this.override === 'startup_getup') return 'getup';
    if (this.override === 'getdown') return 'getdown';
    if (this.override === 'prone') return 'prone';
    if (this.override === 'shutdown') return 'shutdown';
    if (this.override === 'biped_idle') return 'biped';
    if (this.override === 'crawl_idle') return 'crawl';
    if (this.override === 'motion_biped') return 'motion_biped';
    if (this.override === 'motion_crawl') return 'motion_crawl';
    const busy = Math.abs(this.gateTarget - this.gatePhase) > 1e-6 && this.gateStage === 'ready';
    if (busy) return this.gateTarget > this.gatePhase ? 'transition_up' : 'transition_down';
    return this.gatePhase < 0.5 ? 'crawl' : 'biped';
  }

  private get suppressAttitudeTrip(): boolean {
    return (
      this.override === 'recovery' ||
      this.override === 'getup' ||
      this.override === 'startup_getup' ||
      this.override === 'getdown' ||
      this.override === 'prone' ||
      this.override === 'shutdown'
    );
  }

  private inferBaseState(): FsmStateId {
    const busy = Math.abs(this.gateTarget - this.gatePhase) > 1e-6 && this.gateStage === 'ready';
    if (busy) return this.gateTarget > this.gatePhase ? 'TRANSITION_UP' : 'TRANSITION_DOWN';
    return this.gatePhase < 0.5 ? 'CRAWL' : 'BIPED';
  }

  private inferNonSafetyState(): FsmStateId {
    if (this.override === 'biped_idle') return 'BIPED_IDLE';
    if (this.override === 'crawl_idle') return 'CRAWL_IDLE';
    if (this.override === 'motion_biped') return 'BIPED_MOTION';
    if (this.override === 'motion_crawl') return 'CRAWL_MOTION';
    if (this.override === 'recovery') return 'RECOVERY';
    if (this.override === 'getup' || this.override === 'startup_getup') return 'GETUP';
    if (this.override === 'getdown') return 'GETDOWN';
    if (this.override === 'prone') return 'PRONE';
    if (this.override === 'shutdown') return 'SHUTDOWN';
    return this.inferBaseState();
  }

  private recordTransition(prev: FsmStateId, next: FsmStateId, note: string): void {
    if (prev !== next) this.lastTransition = `${prev}->${next}`;
    this.fsmState = next;
    this.eventNote = note;
    this.notify(true);
  }

  // ---- UI actions ----

  public setAutoIdle(enabled: boolean): void {
    this.cfg.autoIdleEnabled = enabled;
    this.idleElapsedS = 0;
    this.eventNote = enabled ? '已开启闲置自动表演 (3s→动作→冷却)' : '已关闭闲置自动表演';
    this.notify(true);
  }

  public setAutoRecovery(enabled: boolean): void {
    this.cfg.autoRecoveryEnabled = enabled;
    this.settleElapsedS = 0;
    this.eventNote = enabled ? '已开启急停后自动倒地自救' : '已关闭急停后自动倒地自救';
    this.notify(true);
  }

  public setSafetyEnabled(enabled: boolean): void {
    this.safety.setEnabled(enabled);
    this.notify(true);
  }

  public requestManualDamping(): void {
    this.safety.requestManualDamping();
    this.fsmState = 'SAFETY_DAMPED';
    this.eventNote = '人工请求立即阻尼 (Kp=0)';
    this.notify(true);
  }

  public restartSimulation(): void {
    this.safety.restart();
    this.onReset();
    this.onExternalReset?.();
    this.notify(true);
  }

  public requestMotion(group: 'biped' | 'crawl', skillIdx: number, source = '手动'): boolean {
    if (!this.ready || !this.motionBipedCtrl || !this.motionCrawlCtrl) {
      this.eventNote = '扩展模型尚未加载完成';
      this.notify(true);
      return false;
    }
    if (this.safety.latched) {
      this.eventNote = '安全阻尼锁存中，禁止播放动作（可点 Recovery 或重置）';
      this.notify(true);
      return false;
    }
    if (this.suppressAttitudeTrip) {
      this.eventNote = '当前非站立/四足稳态，禁止触发表演动作';
      this.notify(true);
      return false;
    }
    if (this.pendingShutdown) {
      this.eventNote = '正在执行关机流程，禁止触发表演动作';
      this.notify(true);
      return false;
    }
    const st = this.inferNonSafetyState();
    if (group === 'biped' && st !== 'BIPED' && st !== 'BIPED_IDLE' && st !== 'BIPED_MOTION') {
      this.eventNote = `状态机拦截：当前为 ${STATE_LABELS_ZH[st]}，禁止触发双足动作`;
      this.notify(true);
      return false;
    }
    if (group === 'crawl' && st !== 'CRAWL' && st !== 'CRAWL_IDLE' && st !== 'CRAWL_MOTION') {
      this.eventNote = `状态机拦截：当前为 ${STATE_LABELS_ZH[st]}，禁止触发四足动作`;
      this.notify(true);
      return false;
    }
    const skills = group === 'biped' ? BIPED_SKILLS : CRAWL_SKILLS;
    if (skills[skillIdx]?.disabled) {
      this.eventNote = `动作已屏蔽：${skills[skillIdx].code} (${skills[skillIdx].labelZh})`;
      this.notify(true);
      return false;
    }
    const q = this.currentQ();
    const prev = this.fsmState;
    const ctrl = group === 'biped' ? this.motionBipedCtrl : this.motionCrawlCtrl;
    const skill = ctrl.start(skillIdx, q);
    this.override = group === 'biped' ? 'motion_biped' : 'motion_crawl';
    this.idleElapsedS = 0;
    this.inCooldown = false;
    this.activeSkillCode = skill.code;
    this.activeSkillLabel = `${skill.code} ${skill.labelZh}`;
    this.startBlend(this.cfg.motionEnterBlendSteps, q);
    this.zeroVelocity();
    this.recordTransition(
      prev,
      group === 'biped' ? 'BIPED_MOTION' : 'CRAWL_MOTION',
      `${source}触发 ${skill.code} (${skill.labelZh})`,
    );
    return true;
  }

  public requestRecovery(chainGetup = true, source = '手动'): boolean {
    if (!this.ready || !this.recoveryCtrl) return false;
    const prev = this.currentState;
    if (this.safety.latched) this.safety.releaseLatchForRecovery();
    else if (this.safety.damping) this.safety.restoreActuatorGains();
    const q = this.currentQ();
    this.recoveryCtrl.start(q);
    this.override = 'recovery';
    this.recoveryChainGetup = chainGetup;
    this.recoveryStartupTarget = null;
    this.startupChainUp = false;
    this.pendingShutdown = false;
    this.proneHoldTarget = null;
    this.realignRemainingS = 0;
    this.realignStopPending = false;
    this.publishPreparation(false);
    this.idleElapsedS = 0;
    this.inCooldown = false;
    this.settleElapsedS = 0;
    this.deferredPostureTarget = null;
    this.activeSkillCode = 'recovery';
    this.activeSkillLabel = 'Recovery (倒地→趴卧)';
    this.blendLeft = 0;
    this.blendFrom = null;
    this.zeroVelocity();
    this.recordTransition(prev, 'RECOVERY', `${source}触发 Recovery${chainGetup ? ' → 自动衔接 Getup' : ''}`);
    return true;
  }

  public requestGetup(source = '手动'): boolean {
    if (!this.ready || !this.getupCtrl) return false;
    const prev = this.currentState;
    if (prev === 'BIPED' || prev === 'BIPED_IDLE' || prev === 'BIPED_MOTION' || prev === 'TRANSITION_UP') {
      this.eventNote = '当前为双足直立态，无需执行趴卧起身 (Getup)';
      this.notify(true);
      return false;
    }
    if (this.safety.latched) this.safety.releaseLatchForRecovery();
    else if (this.safety.damping) this.safety.restoreActuatorGains();
    const q = this.currentQ();
    this.getupCtrl.start(q);
    this.override = 'getup';
    this.recoveryStartupTarget = null;
    this.startupChainUp = false;
    this.pendingShutdown = false;
    this.proneHoldTarget = null;
    this.realignRemainingS = 0;
    this.realignStopPending = false;
    this.publishPreparation(false);
    this.idleElapsedS = 0;
    this.inCooldown = false;
    this.settleElapsedS = 0;
    this.deferredPostureTarget = null;
    this.activeSkillCode = 'getup';
    this.activeSkillLabel = 'Getup (趴卧→四足)';
    this.startBlend(this.cfg.recoveryToGetupBlendSteps, q);
    this.zeroVelocity();
    this.recordTransition(prev, 'GETUP', `${source}触发 Getup (趴卧→四足)`);
    return true;
  }

  public requestShutdown(source = '手动'): boolean {
    if (!this.ready || !this.getupGetdownCtrl) return false;
    if (this.safety.latched) {
      this.eventNote = '安全阻尼锁存中，无法执行关机（可先恢复或重置）';
      this.notify(true);
      return false;
    }
    if (this.override === 'recovery' || this.override === 'getup' || this.override === 'startup_getup') {
      this.eventNote = '正在倒地恢复/开机中，暂不执行关机';
      this.notify(true);
      return false;
    }
    if (this.override === 'prone') {
      this.proneHoldTarget = null;
      this.override = 'shutdown';
      this.activeSkillCode = '';
      this.activeSkillLabel = '';
      this.zeroVelocity();
      this.safety.enterShutdownDamping();
      this.recordTransition('PRONE', 'SHUTDOWN', '已断电 · Kp=0 阻尼无力');
      return true;
    }
    if (this.override === 'getdown' || this.override === 'shutdown') {
      this.eventNote = this.override === 'getdown' ? '已在执行关机趴下' : '已处于关机无力态';
      this.notify(true);
      return true;
    }
    const st = this.inferNonSafetyState();
    if (st === 'CRAWL') {
      this.startGetdown(source);
      return true;
    }
    if (st === 'CRAWL_IDLE') {
      this.pendingShutdown = true;
      this.shutdownSettleElapsedS = 0;
      this.shutdownSettleStableS = 0;
      this.deferredPostureTarget = null;
      this.exitCrawlIdleToBase(`${source}关机：先切四足步态再缓慢趴下`);
      return true;
    }
    if (st === 'CRAWL_MOTION') {
      this.pendingShutdown = true;
      this.shutdownSettleElapsedS = 0;
      this.shutdownSettleStableS = 0;
      this.deferredPostureTarget = null;
      this.abortMotionToBase(`${source}关机：先回四足稳态再缓慢趴下`, this.fsmState);
      return true;
    }
    if (st === 'BIPED' || st === 'BIPED_IDLE') {
      this.pendingShutdown = true;
      this.shutdownSettleElapsedS = 0;
      this.shutdownSettleStableS = 0;
      this.idleElapsedS = 0;
      this.zeroVelocity();
      if (this.override === 'biped_idle') {
        this.deferredPostureTarget = 'quad';
        this.postureSettleElapsedS = 0;
        this.postureSettleStableS = 0;
        this.exitBipedIdleToBase(`${source}关机：先切双足步态→四足→趴下`);
      } else {
        this.deferredPostureTarget = null;
        this.setPosture(0);
        this.eventNote = `${source}关机：先执行 Down (双足→四足)，到位后自动 Getdown 趴下`;
        this.notify(true);
      }
      return true;
    }
    if (st === 'BIPED_MOTION') {
      this.pendingShutdown = true;
      this.shutdownSettleElapsedS = 0;
      this.shutdownSettleStableS = 0;
      this.deferredPostureTarget = 'quad';
      this.postureSettleElapsedS = 0;
      this.postureSettleStableS = 0;
      this.abortMotionToBase(`${source}关机：先回双足稳态→四足→趴下`, this.fsmState);
      return true;
    }
    if (st === 'TRANSITION_DOWN') {
      this.pendingShutdown = true;
      this.eventNote = `${source}关机：等待双足→四足完成后自动 Getdown 趴下`;
      this.notify(true);
      return true;
    }
    this.eventNote = `状态机拦截：当前为 ${STATE_LABELS_ZH[st]}，请稍后再点击关机`;
    this.notify(true);
    return false;
  }

  public requestStartup(target: 'biped' | 'crawl', source = '手动'): boolean {
    if (!this.ready || !this.getupGetdownCtrl || !this.recoveryCtrl) return false;
    const chainUp = target === 'biped';
    const prev = this.currentState;
    if (this.override === 'recovery' || this.override === 'getup' || this.override === 'startup_getup' || this.override === 'getdown') {
      this.eventNote = '当前恢复/开关机动作进行中，请等待完成';
      this.notify(true);
      return false;
    }
    this.pendingShutdown = false;
    this.shutdownSettleElapsedS = 0;
    this.shutdownSettleStableS = 0;

    if (target === 'crawl') {
      if (prev === 'CRAWL' || prev === 'CRAWL_IDLE' || prev === 'CRAWL_MOTION') {
        this.eventNote = '当前已处于四足开机态';
        this.notify(true);
        return false;
      }
      if (prev === 'BIPED' || prev === 'BIPED_IDLE') {
        this.idleElapsedS = 0;
        this.zeroVelocity();
        if (this.override === 'biped_idle') {
          this.deferredPostureTarget = 'quad';
          this.postureSettleElapsedS = 0;
          this.postureSettleStableS = 0;
          this.exitBipedIdleToBase(`${source}切四足：先切双足步态再 Down`);
        } else {
          this.setPosture(0);
          this.eventNote = `${source}切四足：执行 Down (双足→四足)`;
          this.notify(true);
        }
        return true;
      }
      if (prev === 'BIPED_MOTION') {
        this.deferredPostureTarget = 'quad';
        this.postureSettleElapsedS = 0;
        this.postureSettleStableS = 0;
        this.abortMotionToBase(`${source}切四足：先回双足稳态再 Down`, this.fsmState);
        return true;
      }
      if (prev === 'TRANSITION_UP' || prev === 'TRANSITION_DOWN') {
        this.deferredPostureTarget = 'quad';
        this.eventNote = `${source}切四足：等待当前过渡完成后切换至四足`;
        this.notify(true);
        return true;
      }
    } else {
      if (prev === 'BIPED' || prev === 'BIPED_IDLE' || prev === 'BIPED_MOTION' || prev === 'TRANSITION_UP') {
        this.eventNote = '当前已处于双足开机态';
        this.notify(true);
        return false;
      }
      if (prev === 'CRAWL' || prev === 'CRAWL_IDLE' || prev === 'CRAWL_MOTION') {
        this.beginCrawlStandup(`${source}起立：四足稳态小步整理后 Up`);
        return true;
      }
      if (prev === 'TRANSITION_DOWN') {
        this.deferredPostureTarget = 'biped';
        this.eventNote = `${source}开机到双足：等待当前过渡完成后自动 Up 站立`;
        this.notify(true);
        return true;
      }
    }

    if (this.safety.latched) this.safety.releaseLatchForRecovery();
    else if (this.safety.damping) this.safety.restoreActuatorGains();

    if (!this.isProneArmsSpread()) {
      const q = this.currentQ();
      this.recoveryCtrl.start(q);
      this.override = 'recovery';
      this.recoveryChainGetup = true;
      this.recoveryStartupTarget = target;
      this.startupChainUp = chainUp;
      this.idleElapsedS = 0;
      this.inCooldown = false;
      this.settleElapsedS = 0;
      this.deferredPostureTarget = null;
      this.activeSkillCode = 'recovery';
      this.activeSkillLabel = chainUp ? '开机预整理 Recovery → Getup→Up' : '开机预整理 Recovery → Getup';
      this.blendLeft = 0;
      this.blendFrom = null;
      this.zeroVelocity();
      this.recordTransition(
        prev,
        'RECOVERY',
        `${source}开机到${chainUp ? '双足' : '四足'}：未处于趴卧张臂态，先执行 Recovery 整理姿态`,
      );
      return true;
    }

    this.startStartupGetup(target, source, prev);
    return true;
  }

  private isProneArmsSpread(): boolean {
    const ctx = this.lastCtx;
    if (!ctx) return false;
    const projG = quatApplyInv(ctx.rootQuat, [0, 0, -1]);
    const baseZ = ctx.rootPos[2];
    if (!(projG[0] >= 0.78 && Math.abs(projG[1]) <= 0.25 && projG[2] <= -0.05 && baseZ <= 0.14)) {
      return false;
    }
    const q = ctx.jointPos;
    const j = this.jointIdx;
    const armsOpen =
      q[j.left_arm_pitch_joint] >= -0.35 &&
      q[j.right_arm_pitch_joint] <= 0.35 &&
      Math.abs(q[j.left_arm_roll_joint]) <= 0.45 &&
      Math.abs(q[j.right_arm_roll_joint]) <= 0.45 &&
      Math.abs(q[j.left_elbow_joint]) <= 0.65 &&
      Math.abs(q[j.right_elbow_joint]) <= 0.65;
    const legsFlat =
      Math.abs(q[j.left_hip_pitch_joint]) <= 0.75 &&
      Math.abs(q[j.right_hip_pitch_joint]) <= 0.75 &&
      Math.abs(q[j.left_knee_joint]) <= 0.75 &&
      Math.abs(q[j.right_knee_joint]) <= 0.75;
    return armsOpen && legsFlat;
  }

  private startStartupGetup(target: 'biped' | 'crawl', source: string, prev: FsmStateId): void {
    if (!this.getupGetdownCtrl) return;
    const chainUp = target === 'biped';
    const q = this.currentQ();
    const skill = this.getupGetdownCtrl.start(0, q);
    this.override = 'startup_getup';
    this.recoveryStartupTarget = null;
    this.startupChainUp = chainUp;
    this.idleElapsedS = 0;
    this.inCooldown = false;
    this.settleElapsedS = 0;
    this.deferredPostureTarget = null;
    this.activeSkillCode = skill.code;
    this.activeSkillLabel = chainUp ? '蒸馏 Getup 开机到双足 (Getup→Up)' : '蒸馏 Getup 开机到四足 (Getup)';
    this.startBlend(this.cfg.recoveryToGetupBlendSteps, q);
    this.zeroVelocity();
    this.recordTransition(
      prev,
      'GETUP',
      chainUp ? `${source}开机到双足：蒸馏 Getup → Up` : `${source}开机到四足：蒸馏 Getup`,
    );
  }

  private startGetdown(source: string): void {
    if (!this.getupGetdownCtrl) return;
    const prev = this.fsmState;
    const q = this.currentQ();
    const skill = this.getupGetdownCtrl.start(1, q);
    this.override = 'getdown';
    this.pendingShutdown = false;
    this.shutdownSettleElapsedS = 0;
    this.shutdownSettleStableS = 0;
    this.proneHoldTarget = null;
    this.startupChainUp = false;
    this.idleElapsedS = 0;
    this.inCooldown = false;
    this.deferredPostureTarget = null;
    this.activeSkillCode = skill.code;
    this.activeSkillLabel = `${skill.code} ${skill.labelZh}`;
    this.startBlend(this.cfg.getdownEnterBlendSteps, q);
    this.zeroVelocity();
    this.recordTransition(prev, 'GETDOWN', `${source}触发 Getdown (四足→缓慢趴下关机)`);
  }

  // ---- ControlStepHook ----

  public onReset(): void {
    this.safety.restart();
    this.override = null;
    this.recoveryChainGetup = true;
    this.recoveryStartupTarget = null;
    this.startupChainUp = false;
    this.pendingShutdown = false;
    this.shutdownSettleElapsedS = 0;
    this.shutdownSettleStableS = 0;
    this.proneHoldTarget = null;
    this.proneSettleElapsedS = 0;
    this.proneNextGetup = null;
    this.realignRemainingS = 0;
    this.realignStopPending = false;
    this.publishPreparation(false);
    this.bipedStopStableS = 0;
    this.crawlStopStableS = 0;
    this.idleElapsedS = 0;
    this.inCooldown = false;
    this.settleElapsedS = 0;
    this.deferredPostureTarget = null;
    this.postureSettleElapsedS = 0;
    this.postureSettleStableS = 0;
    this.blendFrom = null;
    this.blendTotal = 0;
    this.blendLeft = 0;
    this.lastApplied = null;
    this.gatePhase = 1;
    this.gateTarget = 1;
    this.gateStage = 'ready';
    this.gateFrame = 0;
    this.lastPostureCmd = 1;
    this.activeSkillCode = '';
    this.activeSkillLabel = '';
    this.fsmState = 'BIPED';
    this.lastTransition = '';
    this.enteredInitialIdle = false;
    this.eventNote = this.ready ? '已重置 · 闲置 3s 自动表演' : '正在加载 V038 扩展模型…';
    this.notify(true);
  }

  public async onStep(ctx: ControlStepContext): Promise<Float32Array | null> {
    this.lastCtx = ctx;
    this.lastQ = new Float32Array(ctx.jointPos);

    // Enter BIPED_IDLE on first step once extended models are ready.
    if (this.ready && !this.enteredInitialIdle && this.override === null && this.inferBaseState() === 'BIPED') {
      this.enteredInitialIdle = true;
      this.enterBipedIdle(0, false, '双足待机 (biped:01)');
    }

    // 1. Pre-step safety check.
    const latched = this.safety.evaluatePreStep(ctx, this.activeMode, this.suppressAttitudeTrip, this.gateFrame);
    if (latched) {
      if (this.onSafetyLatchedStep(ctx)) {
        // Auto-recovery released latch and switched to RECOVERY; run it immediately this step.
      } else {
        this.safety.enforceDamping();
        this.notify();
        return null;
      }
    }

    // 2. Run orchestrator step.
    let target: Float32Array;
    if (!this.ready) {
      target = new Float32Array(ctx.baseAction);
    } else {
      target = await this.stepOrchestrator(ctx);
    }

    // 3. Cosine S-curve blend + per-joint velocity guard.
    if (this.blendLeft > 0 && this.blendFrom) {
      const stepIdx = this.blendTotal - this.blendLeft + 1;
      target = smoothBlend(this.blendFrom, target, stepIdx, this.blendTotal);
      if (this.lastApplied && this.cfg.maxBlendVelRadS > 0) {
        const maxStep = this.cfg.maxBlendVelRadS * ctx.dt;
        for (let i = 0; i < target.length; i++) {
          target[i] = clamp(target[i], this.lastApplied[i] - maxStep, this.lastApplied[i] + maxStep);
        }
      }
      this.blendLeft -= 1;
    }

    // 4. Post-step safety validation.
    if (!this.safety.evaluateOutput(ctx, target)) {
      this.fsmState = 'SAFETY_DAMPED';
      this.notify(true);
      return null;
    }

    this.lastApplied = new Float32Array(target);
    this.notify();
    return target;
  }

  private onSafetyLatchedStep(ctx: ControlStepContext): boolean {
    this.fsmState = 'SAFETY_DAMPED';
    this.activeSkillCode = '';
    this.activeSkillLabel = '';
    if (!this.cfg.autoRecoveryEnabled || !this.ready || this.safety.ruleKey === 'health') {
      this.settleElapsedS = 0;
      return false;
    }
    const ang = Math.hypot(ctx.rootAngVelB[0], ctx.rootAngVelB[1], ctx.rootAngVelB[2]);
    const lin = Math.hypot(ctx.rootLinVelW[0], ctx.rootLinVelW[1], ctx.rootLinVelW[2]);
    if (!Number.isFinite(ang) || !Number.isFinite(lin)) {
      this.settleElapsedS = 0;
      return false;
    }
    if (ang <= this.cfg.autoRecoveryMaxAngVel && lin <= this.cfg.autoRecoveryMaxLinVel) {
      this.settleElapsedS += ctx.dt;
    } else {
      this.settleElapsedS = 0;
    }
    if (this.settleElapsedS + 1e-9 >= this.cfg.autoRecoverySettleS) {
      return this.requestRecovery(true, '自动自救');
    }
    return false;
  }

  private beginCrawlStandup(reason: string): void {
    if (this.deferredPostureTarget === 'biped') {
      this.setPosture(0);
      return;
    }
    this.setPosture(0);
    this.deferredPostureTarget = 'biped';
    this.postureSettleElapsedS = this.postureSettleStableS = 0;
    this.idleElapsedS = 0;
    this.zeroVelocity();
    this.realignStopPending = false;
    this.realignRemainingS = this.cfg.getupRealignEnabled ? this.cfg.getupRealignDurationS : 0;
    if (this.override === 'crawl_idle') this.exitCrawlIdleToBase(reason);
    else if (this.override === 'motion_crawl') this.abortMotionToBase(reason, this.fsmState);
    this.eventNote = reason;
    this.publishPreparation(true);
  }

  private publishPreparation(active: boolean): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pikachu-posture-prepare', { detail: { active } }));
    }
  }

  public beforeStep(ctx: ControlStepContext): void {
    this.lastCtx = ctx;
    this.lastQ = new Float32Array(ctx.jointPos);
    if (!this.ready || this.safety.latched) return;
    if (this.realignStopPending) {
      this.realignStopPending = false;
      this.zeroVelocity();
    }
    const postureVal = ctx.getCommand('posture')[0] >= 0.5 ? 1 : 0;
    const postureChanged = postureVal !== this.lastPostureCmd;
    const requestedPosture: 'biped' | 'quad' | null = postureChanged ? (postureVal >= 0.5 ? 'biped' : 'quad') : null;
    this.lastPostureCmd = postureVal;

    if (requestedPosture === 'biped' && !this.pendingShutdown &&
      (this.currentState === 'CRAWL' || this.currentState === 'CRAWL_IDLE' || this.currentState === 'CRAWL_MOTION')) {
      this.beginCrawlStandup('起立请求抢占：四足稳态小步整理 1s 后 Up');
    }
    if (this.deferredPostureTarget === 'biped') this.zeroVelocity();

    // 1. Check command preemption while in idle or motion.
    if (this.override === 'biped_idle') {
      if (this.hasVelocityCmd(ctx)) {
        this.deferredPostureTarget = null;
        this.exitBipedIdleToBase('速度命令 → 双足行走');
      } else if (requestedPosture === 'quad') {
        // Hold posture at biped until settled, then trigger quad.
        this.setPosture(1);
        this.deferredPostureTarget = 'quad';
        this.postureSettleElapsedS = 0;
        this.postureSettleStableS = 0;
        this.exitBipedIdleToBase('切四足：先稳定双足再 Down');
      }
    } else if (this.override === 'crawl_idle') {
      if (this.hasVelocityCmd(ctx)) {
        this.deferredPostureTarget = null;
        this.exitCrawlIdleToBase('速度命令 → 四足爬行');
      } else if (requestedPosture === 'biped') {
        this.setPosture(0);
        this.deferredPostureTarget = 'biped';
        this.postureSettleElapsedS = 0;
        this.postureSettleStableS = 0;
        if (this.cfg.getupRealignEnabled && this.cfg.getupRealignDurationS > 0) {
          this.realignRemainingS = this.cfg.getupRealignDurationS;
        }
        this.exitCrawlIdleToBase('切双足：先回四足步态整理姿态再 Up');
      }
    } else if (this.override === 'motion_biped' || this.override === 'motion_crawl') {
      if (this.hasVelocityCmd(ctx)) {
        this.deferredPostureTarget = null;
        this.abortMotionToBase('速度命令抢占', this.fsmState);
      } else if (requestedPosture) {
        const cur = this.override === 'motion_biped' ? 'biped' : 'quad';
        if (requestedPosture !== cur) {
          this.setPosture(cur === 'biped' ? 1 : 0);
          this.deferredPostureTarget = requestedPosture;
          this.postureSettleElapsedS = 0;
          this.postureSettleStableS = 0;
          if (requestedPosture === 'biped' && this.cfg.getupRealignEnabled) {
            this.realignRemainingS = this.cfg.getupRealignDurationS;
          }
          this.abortMotionToBase(
            `先回${cur === 'biped' ? '双足稳态' : '四足稳态'}稳定再切${requestedPosture === 'quad' ? '四足' : '双足'}`,
            this.fsmState,
          );
        } else {
          this.abortMotionToBase('姿态请求回稳态', this.fsmState);
        }
      }
    }

    if (this.override === null) this.prepareBaseCommands(ctx);
  }

  private async stepOrchestrator(ctx: ControlStepContext): Promise<Float32Array> {
    const dt = ctx.dt;
    // 2. Execute active branch.
    if (this.override === 'recovery') return this.stepRecovery(ctx);
    if (this.override === 'getup') return this.stepGetup(ctx);
    if (this.override === 'startup_getup') return this.stepStartupGetup(ctx);
    if (this.override === 'getdown') return this.stepGetdown(ctx);
    if (this.override === 'prone') return this.stepProne(ctx);
    if (this.override === 'shutdown') return this.stepShutdown(ctx);
    if (this.override === 'biped_idle') return this.stepBipedIdle(ctx);
    if (this.override === 'crawl_idle') return this.stepCrawlIdle(ctx);
    if (this.override === 'motion_biped' || this.override === 'motion_crawl') return this.stepMotion(ctx);
    return this.stepBase(ctx, dt);
  }

  private prepareBaseCommands(ctx: ControlStepContext): void {
    const dt = ctx.dt;
    if (
      this.cfg.getupRealignEnabled && this.cfg.getupRealignDurationS > 0 &&
      !this.pendingShutdown && this.deferredPostureTarget === null &&
      this.realignRemainingS <= 0 && this.inferBaseState() === 'CRAWL' &&
      ctx.getCommand('posture')[0] >= 0.5
    ) {
      this.beginCrawlStandup('起立请求抢占：四足稳态小步整理 1s 后 Up');
    }

    const realigning = this.realignRemainingS > 0;
    if (realigning) {
      if (this.inferBaseState() !== 'CRAWL' || this.pendingShutdown) {
        this.realignRemainingS = 0;
        this.realignStopPending = false;
        this.publishPreparation(false);
        this.zeroVelocity();
      } else if (this.blendLeft === 0) {
        ctx.setCommand('twist:lin_vel_x', this.cfg.getupRealignVx);
        ctx.setCommand('twist:lin_vel_y', 0);
        ctx.setCommand('twist:ang_vel_z', 0);
        this.realignRemainingS = Math.max(0, this.realignRemainingS - dt);
        if (this.realignRemainingS <= 1e-9) {
          this.realignRemainingS = 0;
          this.realignStopPending = true;
          this.eventNote = this.deferredPostureTarget === 'biped'
            ? '四足小步重整完成 → 停稳后自动 Up 站立'
            : '四足小步重整完成 → 进入四足稳态';
        } else {
          this.eventNote = `四足小步重整姿态中 (剩余 ${this.realignRemainingS.toFixed(1)}s)`;
        }
      } else {
        this.zeroVelocity();
      }
    }

    // Deferred posture switch settle window.
    if (this.deferredPostureTarget !== null && !realigning) {
      if (this.deferredPostureTarget !== 'biped' && this.hasVelocityCmd(ctx)) {
        this.deferredPostureTarget = null;
        this.postureSettleElapsedS = 0;
        this.postureSettleStableS = 0;
        this.eventNote = '速度命令介入，已取消待执行姿态切换';
      } else {
        this.zeroVelocity();
        if (this.blendLeft === 0) {
          this.postureSettleElapsedS += dt;
          const lin = Math.hypot(ctx.rootLinVelW[0], ctx.rootLinVelW[1]);
          const ang = Math.hypot(ctx.rootAngVelB[0], ctx.rootAngVelB[1], ctx.rootAngVelB[2]);
          const stable = lin <= this.cfg.postureSwitchMaxLinVel && ang <= this.cfg.postureSwitchMaxAngVel;
          this.postureSettleStableS = stable ? this.postureSettleStableS + dt : 0;
          const ready =
            this.postureSettleElapsedS + 1e-9 >= this.cfg.postureSwitchSettleMinS &&
            this.postureSettleStableS + 1e-9 >= this.cfg.postureSwitchSettleStableS;
          const timedOut = this.postureSettleElapsedS + 1e-9 >= this.cfg.postureSwitchSettleTimeoutS;
          const tgtZh = this.deferredPostureTarget === 'quad' ? '四足' : '双足';
          if (ready || (timedOut && this.deferredPostureTarget === 'quad')) {
            const tp = this.deferredPostureTarget;
            this.deferredPostureTarget = null;
            this.postureSettleElapsedS = 0;
            this.postureSettleStableS = 0;
            this.setPosture(tp === 'biped' ? 1 : 0);
            if (tp === 'biped') this.publishPreparation(false);
            this.eventNote = `稳态已稳定，开始切换至${tgtZh}`;
          } else if (timedOut) {
            this.deferredPostureTarget = null;
            this.publishPreparation(false);
            this.eventNote = '起立准备超时：机身仍在移动，保持四足';
          } else {
            this.eventNote = `稳态稳定中 (${this.postureSettleElapsedS.toFixed(1)}/${this.cfg.postureSwitchSettleMinS.toFixed(1)}s) → 待切${tgtZh}`;
          }
        }
      }
    }

    // Pending shutdown once in CRAWL.
    if (this.pendingShutdown && this.deferredPostureTarget === null && this.inferBaseState() === 'CRAWL') {
      this.zeroVelocity();
      if (this.blendLeft === 0) {
        this.shutdownSettleElapsedS += dt;
        const lin = Math.hypot(ctx.rootLinVelW[0], ctx.rootLinVelW[1]);
        const ang = Math.hypot(ctx.rootAngVelB[0], ctx.rootAngVelB[1], ctx.rootAngVelB[2]);
        const stable = lin <= this.cfg.postureSwitchMaxLinVel && ang <= this.cfg.postureSwitchMaxAngVel;
        this.shutdownSettleStableS = stable ? this.shutdownSettleStableS + dt : 0;
        const ready =
          this.shutdownSettleElapsedS + 1e-9 >= this.cfg.postureSwitchSettleMinS &&
          this.shutdownSettleStableS + 1e-9 >= this.cfg.postureSwitchSettleStableS;
        const timedOut = this.shutdownSettleElapsedS + 1e-9 >= this.cfg.postureSwitchSettleTimeoutS;
        if (ready || timedOut) {
          this.startGetdown('关机流程');
          return;
        }
        this.eventNote = `关机四足稳态确认 (${this.shutdownSettleElapsedS.toFixed(1)}/${this.cfg.postureSwitchSettleMinS.toFixed(1)}s) → 即将 Getdown`;
      }
    }

  }

  private async stepBase(
    ctx: ControlStepContext,
    dt: number,
  ): Promise<Float32Array> {
    if (this.gateStage === 'braking') {
      this.eventNote = this.gatePhase < 0.5
        ? '四足刹停中 (v=0, 1.0s) → 停稳后自动起立'
        : '双足刹停中 (v=0) → 停稳后自动趴下';
    }

    const prevState = this.fsmState;
    const newState = this.inferBaseState();
    if (newState !== prevState) {
      if (
        (prevState === 'TRANSITION_DOWN' && newState === 'CRAWL') ||
        (prevState === 'TRANSITION_UP' && newState === 'BIPED')
      ) {
        this.startBlend(this.cfg.handoffBlendSteps, ctx.jointPos);
      }
      this.recordTransition(prevState, newState, `切换至 ${STATE_LABELS_ZH[newState]}`);
      this.idleElapsedS = 0;
      if (newState !== 'BIPED' && newState !== 'CRAWL') this.inCooldown = false;
    }

    // Auto enter biped_idle when stopped & stable.
    if (
      newState === 'BIPED' &&
      !this.pendingShutdown &&
      this.deferredPostureTarget === null &&
      !this.hasVelocityCmd(ctx) &&
      this.gateStage === 'ready'
    ) {
      const lin = Math.hypot(ctx.rootLinVelW[0], ctx.rootLinVelW[1]);
      const ang = Math.hypot(ctx.rootAngVelB[0], ctx.rootAngVelB[1], ctx.rootAngVelB[2]);
      const stable = lin <= this.cfg.postureSwitchMaxLinVel && ang <= this.cfg.postureSwitchMaxAngVel;
      this.bipedStopStableS = stable ? this.bipedStopStableS + dt : 0;
      if (this.bipedStopStableS + 1e-9 >= this.cfg.bipedWalkToIdleSettleS) {
        this.bipedStopStableS = 0;
        this.enterBipedIdle(this.cfg.motionEnterBlendSteps, this.inCooldown, '双足停稳 → 切入 idle (biped:01)');
      }
    } else {
      this.bipedStopStableS = 0;
    }

    // Auto enter crawl_idle when stopped & stable.
    if (
      newState === 'CRAWL' &&
      !this.pendingShutdown &&
      this.realignRemainingS <= 0 &&
      this.deferredPostureTarget === null &&
      !this.hasVelocityCmd(ctx) &&
      this.gateStage === 'ready'
    ) {
      const lin = Math.hypot(ctx.rootLinVelW[0], ctx.rootLinVelW[1]);
      const ang = Math.hypot(ctx.rootAngVelB[0], ctx.rootAngVelB[1], ctx.rootAngVelB[2]);
      const stable = lin <= this.cfg.postureSwitchMaxLinVel && ang <= this.cfg.postureSwitchMaxAngVel;
      this.crawlStopStableS = stable ? this.crawlStopStableS + dt : 0;
      if (this.crawlStopStableS + 1e-9 >= this.cfg.crawlWalkToIdleSettleS) {
        this.crawlStopStableS = 0;
        this.enterCrawlIdle(this.cfg.motionEnterBlendSteps, this.inCooldown, '四足停稳 → 切入 idle (crawl:01)');
      }
    } else {
      this.crawlStopStableS = 0;
      if (this.hasVelocityCmd(ctx)) this.inCooldown = false;
    }

    return new Float32Array(ctx.baseAction);
  }

  private async stepBipedIdle(ctx: ControlStepContext): Promise<Float32Array> {
    const ctrl = this.motionBipedCtrl!;
    const projG = quatApplyInv(ctx.rootQuat, [0, 0, -1]);
    if (ctrl.finished) {
      ctrl.start(0, ctx.jointPos);
      this.startBlend(Math.min(10, this.cfg.motionEnterBlendSteps), ctx.jointPos);
    }
    const target = await ctrl.step(ctx.jointPos, ctx.jointVel, projG, ctx.rootAngVelB);
    if (this.cfg.autoIdleEnabled && !this.pendingShutdown && this.deferredPostureTarget === null) {
      this.idleElapsedS += ctx.dt;
      const threshold = this.inCooldown ? this.cfg.idleCooldownS : this.cfg.idleTriggerS;
      if (this.idleElapsedS + 1e-9 >= threshold) {
        this.requestMotion('biped', this.pickRandomSkill('biped'), '闲置自动');
      }
    } else {
      this.idleElapsedS = 0;
    }
    return target;
  }

  private async stepCrawlIdle(ctx: ControlStepContext): Promise<Float32Array> {
    const ctrl = this.motionCrawlCtrl!;
    const projG = quatApplyInv(ctx.rootQuat, [0, 0, -1]);
    if (ctrl.finished) {
      ctrl.start(0, ctx.jointPos);
      this.startBlend(Math.min(10, this.cfg.motionEnterBlendSteps), ctx.jointPos);
    }
    const target = await ctrl.step(ctx.jointPos, ctx.jointVel, projG, ctx.rootAngVelB);
    if (this.cfg.autoIdleEnabled && !this.pendingShutdown && this.deferredPostureTarget === null) {
      this.idleElapsedS += ctx.dt;
      const threshold = this.inCooldown ? this.cfg.idleCooldownS : this.cfg.idleTriggerS;
      if (this.idleElapsedS + 1e-9 >= threshold) {
        this.requestMotion('crawl', this.pickRandomSkill('crawl'), '闲置自动');
      }
    } else {
      this.idleElapsedS = 0;
    }
    return target;
  }

  private async stepMotion(ctx: ControlStepContext): Promise<Float32Array> {
    const isBiped = this.override === 'motion_biped';
    const ctrl = isBiped ? this.motionBipedCtrl! : this.motionCrawlCtrl!;
    if (ctrl.finished) {
      const skill = ctrl.activeSkill;
      const prev = this.fsmState;
      if (skill.endsProne) {
        this.enterProne(this.lastApplied ?? ctx.jointPos, prev, 'getup', `${skill.code} 完成 → 趴卧稳态停稳后衔接 Getup`);
        return this.stepProne(ctx);
      }
      if (isBiped) {
        this.enterBipedIdle(this.cfg.motionExitBlendSteps, true, `${skill.code} 完成 → idle 保持 ${this.cfg.idleCooldownS.toFixed(0)}s`);
        return this.stepBipedIdle(ctx);
      }
      this.enterCrawlIdle(this.cfg.motionExitBlendSteps, true, `${skill.code} 完成 → 四足 idle 保持 ${this.cfg.idleCooldownS.toFixed(0)}s`);
      return this.stepCrawlIdle(ctx);
    }
    const projG = quatApplyInv(ctx.rootQuat, [0, 0, -1]);
    return ctrl.step(ctx.jointPos, ctx.jointVel, projG, ctx.rootAngVelB);
  }

  private async stepRecovery(ctx: ControlStepContext): Promise<Float32Array> {
    const ctrl = this.recoveryCtrl!;
    const projG = quatApplyInv(ctx.rootQuat, [0, 0, -1]);
    const target = await ctrl.step(
      ctx.jointPos, ctx.jointVel, projG, ctx.rootAngVelB, ctx.jointLimitsLo, ctx.jointLimitsHi, ctx.dt,
    );
    const elapsed = ctrl.elapsedS;
    const proneOriOk = projG[0] >= 0.78 && Math.abs(projG[1]) <= 0.25 && projG[2] <= -0.05;
    const angNorm = Math.hypot(ctx.rootAngVelB[0], ctx.rootAngVelB[1], ctx.rootAngVelB[2]);
    const proneOk = elapsed >= this.cfg.recoveryMinS && proneOriOk && angNorm <= 0.45;
    if (proneOk || elapsed >= this.cfg.recoveryMaxS) {
      let nextGetup: 'getup' | 'startup_crawl' | 'startup_biped' | null = null;
      let note = 'Recovery 到位 · 趴卧保持（可开机或关机）';
      if (this.recoveryStartupTarget) {
        const st = this.recoveryStartupTarget;
        this.recoveryStartupTarget = null;
        nextGetup = st === 'biped' ? 'startup_biped' : 'startup_crawl';
        note = `Recovery 到位 → 趴卧稳态停稳后衔接开机 (${st})`;
      } else if (this.recoveryChainGetup) {
        nextGetup = 'getup';
        note = 'Recovery 到位 → 趴卧稳态停稳后衔接 Getup';
      }
      this.enterProne(target, 'RECOVERY', nextGetup, note);
    }
    return target;
  }

  private async stepGetup(ctx: ControlStepContext): Promise<Float32Array> {
    const ctrl = this.getupCtrl!;
    const projG = quatApplyInv(ctx.rootQuat, [0, 0, -1]);
    const target = await ctrl.step(
      ctx.jointPos, ctx.jointVel, projG, ctx.rootAngVelB, ctx.jointLimitsLo, ctx.jointLimitsHi, ctx.dt,
    );
    if (this.cfg.getupHeadCenterEnabled) {
      this.applyGetupHeadGuard(target, ctrl.getFiltered());
    }
    const elapsed = ctrl.elapsedS;
    const crawlOriOk = projG[0] >= 0.78 && Math.abs(projG[1]) <= 0.25 && projG[2] <= -0.05;
    const crawlOk = elapsed >= this.cfg.getupMinS && crawlOriOk && ctx.rootPos[2] >= 0.14;
    if (crawlOk || elapsed >= this.cfg.getupMaxS) {
      const chainUp = this.startupChainUp;
      this.startupChainUp = false;
      this.handoffGetupToCrawl(ctx.jointPos, chainUp);
    }
    return target;
  }

  private async stepStartupGetup(ctx: ControlStepContext): Promise<Float32Array> {
    const ctrl = this.getupGetdownCtrl!;
    const projG = quatApplyInv(ctx.rootQuat, [0, 0, -1]);
    const target = await ctrl.step(ctx.jointPos, ctx.jointVel, projG, ctx.rootAngVelB);
    if (this.cfg.getupHeadCenterEnabled) {
      this.applyGetupHeadGuard(target, ctrl.getLastAbsTarget());
    }
    if (ctrl.finished) {
      const chainUp = this.startupChainUp;
      this.startupChainUp = false;
      this.handoffGetupToCrawl(ctx.jointPos, chainUp);
    }
    return target;
  }

  private async stepGetdown(ctx: ControlStepContext): Promise<Float32Array> {
    const ctrl = this.getupGetdownCtrl!;
    const projG = quatApplyInv(ctx.rootQuat, [0, 0, -1]);
    const target = await ctrl.step(ctx.jointPos, ctx.jointVel, projG, ctx.rootAngVelB);
    if (ctrl.finished) {
      this.override = 'shutdown';
      this.activeSkillCode = '';
      this.activeSkillLabel = '';
      this.zeroVelocity();
      this.safety.enterShutdownDamping();
      this.recordTransition('GETDOWN', 'SHUTDOWN', '关机完成 · Kp=0 阻尼无力');
    }
    return target;
  }

  private async stepProne(ctx: ControlStepContext): Promise<Float32Array> {
    this.zeroVelocity();
    if (!this.proneHoldTarget) this.proneHoldTarget = new Float32Array(ctx.jointPos);
    if (this.proneNextGetup) {
      this.proneSettleElapsedS += ctx.dt;
      if (this.proneSettleElapsedS + 1e-9 >= this.cfg.proneSettleS) {
        const act = this.proneNextGetup;
        this.proneNextGetup = null;
        this.proneSettleElapsedS = 0;
        if (act === 'startup_biped') {
          this.startStartupGetup('biped', '趴卧稳态停稳衔接', 'PRONE');
          return this.stepStartupGetup(ctx);
        }
        if (act === 'startup_crawl') {
          this.startStartupGetup('crawl', '趴卧稳态停稳衔接', 'PRONE');
          return this.stepStartupGetup(ctx);
        }
        this.requestGetup('趴卧稳态停稳衔接');
        return this.stepGetup(ctx);
      }
    }
    return new Float32Array(this.proneHoldTarget);
  }

  private stepShutdown(ctx: ControlStepContext): Float32Array {
    this.zeroVelocity();
    return new Float32Array(ctx.jointPos);
  }

  private applyGetupHeadGuard(target: Float32Array, sync?: Float32Array): void {
    target[this.headRollIdx] = clamp(target[this.headRollIdx], -this.cfg.getupHeadRollLimitRad, this.cfg.getupHeadRollLimitRad);
    target[this.headYawIdx] = clamp(target[this.headYawIdx], -this.cfg.getupHeadYawLimitRad, this.cfg.getupHeadYawLimitRad);
    target[this.headPitchIdx] = clamp(target[this.headPitchIdx], this.cfg.getupHeadPitchMinRad, this.cfg.getupHeadPitchMaxRad);
    if (sync) {
      sync[this.headRollIdx] = target[this.headRollIdx];
      sync[this.headYawIdx] = target[this.headYawIdx];
      sync[this.headPitchIdx] = target[this.headPitchIdx];
    }
  }

  // ---- Internal helpers ----

  private enterBipedIdle(blendSteps: number, inCooldown: boolean, note: string): void {
    if (!this.motionBipedCtrl) return;
    const prev = this.fsmState;
    const q = this.lastApplied ?? this.currentQ();
    this.motionBipedCtrl.start(0, q);
    this.override = 'biped_idle';
    this.idleElapsedS = 0;
    this.inCooldown = inCooldown;
    this.bipedStopStableS = 0;
    this.activeSkillCode = '';
    this.activeSkillLabel = '';
    this.zeroVelocity();
    this.startBlend(blendSteps, q);
    this.recordTransition(prev, 'BIPED_IDLE', note);
  }

  private exitBipedIdleToBase(reason: string): void {
    const prev = this.fsmState;
    const q = this.lastApplied ?? this.currentQ();
    this.override = null;
    this.idleElapsedS = 0;
    this.inCooldown = false;
    this.bipedStopStableS = 0;
    this.activeSkillCode = '';
    this.activeSkillLabel = '';
    dispatchGateControl('resetHold');
    this.startBlend(this.cfg.motionPreemptBlendSteps, q);
    this.recordTransition(prev, 'BIPED', reason);
  }

  private enterCrawlIdle(blendSteps: number, inCooldown: boolean, note: string): void {
    if (!this.motionCrawlCtrl) return;
    const prev = this.fsmState;
    const q = this.lastApplied ?? this.currentQ();
    this.motionCrawlCtrl.start(0, q);
    this.override = 'crawl_idle';
    this.idleElapsedS = 0;
    this.inCooldown = inCooldown;
    this.crawlStopStableS = 0;
    this.activeSkillCode = '';
    this.activeSkillLabel = '';
    this.zeroVelocity();
    this.startBlend(blendSteps, q);
    this.recordTransition(prev, 'CRAWL_IDLE', note);
  }

  private exitCrawlIdleToBase(reason: string): void {
    const prev = this.fsmState;
    const q = this.lastApplied ?? this.currentQ();
    this.override = null;
    this.idleElapsedS = 0;
    this.inCooldown = false;
    this.crawlStopStableS = 0;
    this.activeSkillCode = '';
    this.activeSkillLabel = '';
    this.startBlend(this.cfg.motionPreemptBlendSteps, q);
    this.recordTransition(prev, 'CRAWL', reason);
  }

  private abortMotionToBase(reason: string, prevState: FsmStateId): void {
    const q = this.lastApplied ?? this.currentQ();
    const targetState: FsmStateId = this.override === 'motion_biped' ? 'BIPED' : 'CRAWL';
    this.override = null;
    this.idleElapsedS = 0;
    this.inCooldown = false;
    this.activeSkillCode = '';
    this.activeSkillLabel = '';
    this.startBlend(this.cfg.motionPreemptBlendSteps, q);
    this.recordTransition(prevState, targetState, `${reason} → 立即切回控制`);
  }

  private enterProne(
    holdTarget: Float32Array,
    prev: FsmStateId,
    nextGetup: 'getup' | 'startup_crawl' | 'startup_biped' | null,
    note: string,
  ): void {
    this.proneHoldTarget = new Float32Array(holdTarget);
    this.proneSettleElapsedS = 0;
    this.proneNextGetup = nextGetup;
    this.override = 'prone';
    this.activeSkillCode = '';
    this.activeSkillLabel = nextGetup ? '趴卧稳态停稳中 (PRONE → GETUP)' : '趴卧稳态保持 (PRONE)';
    this.zeroVelocity();
    this.recordTransition(prev, 'PRONE', note);
  }

  private handoffGetupToCrawl(currentQ: Float32Array, chainUp: boolean): void {
    const prev = this.fsmState;
    this.override = null;
    this.idleElapsedS = 0;
    this.inCooldown = !chainUp;
    this.activeSkillCode = '';
    this.activeSkillLabel = '';
    this.zeroVelocity();
    this.gatePhase = 0;
    this.gateTarget = 0;
    this.gateStage = 'ready';
    this.lastPostureCmd = 0;
    dispatchGateControl('forceCrawl');
    const refQ = this.lastApplied ?? currentQ;
    this.startBlend(this.cfg.getupToCrawlBlendSteps, refQ);
    const doRealign =
      this.cfg.getupRealignEnabled &&
      this.cfg.getupRealignDurationS > 0 &&
      (chainUp || this.cfg.getupRealignApplyOnCrawlOnly);
    this.realignStopPending = false;
    this.realignRemainingS = doRealign ? this.cfg.getupRealignDurationS : 0;
    if (chainUp) {
      this.deferredPostureTarget = 'biped';
      this.postureSettleElapsedS = 0;
      this.postureSettleStableS = 0;
      this.recordTransition(
        prev,
        'CRAWL',
        doRealign
          ? `开机 Getup 完成 → 四足小步重整 ${this.cfg.getupRealignDurationS.toFixed(1)}s 后自动 Up`
          : '开机 Getup 完成 → 四足稳态确认后自动 Up',
      );
    } else {
      this.recordTransition(
        prev,
        'CRAWL',
        doRealign
          ? `Getup 完成 → 平滑交接至四足并小步重整 ${this.cfg.getupRealignDurationS.toFixed(1)}s`
          : 'Getup 完成 → 平滑交接至四足策略',
      );
    }
  }

  private startBlend(steps: number, fallbackQ: Float32Array): void {
    const n = Math.max(0, Math.round(steps));
    if (n <= 0) {
      this.blendFrom = null;
      this.blendTotal = 0;
      this.blendLeft = 0;
      return;
    }
    this.blendFrom = new Float32Array(this.lastApplied ?? fallbackQ);
    this.blendTotal = n;
    this.blendLeft = n;
  }

  private pickRandomSkill(group: 'biped' | 'crawl'): number {
    const list = group === 'biped' ? BIPED_SKILLS : CRAWL_SKILLS;
    let candidates = list.filter((s) => s.autoIdleSafe && !s.disabled).map((s) => s.index);
    if (group === 'crawl') {
      const prev = this.lastAutoSkill[group];
      if (candidates.length > 1 && prev !== undefined) {
        candidates = candidates.filter((c) => c !== prev);
      }
    }
    const choice = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
    this.lastAutoSkill[group] = choice;
    return choice;
  }

  private currentQ(): Float32Array {
    return this.lastQ ? new Float32Array(this.lastQ) : new Float32Array(23);
  }

  private hasVelocityCmd(ctx: ControlStepContext): boolean {
    const twist = ctx.getCommand('twist');
    return (
      Math.abs(twist[0]) > this.cfg.velocityPreemptEps ||
      Math.abs(twist[1]) > this.cfg.velocityPreemptEps ||
      Math.abs(twist[2]) > this.cfg.velocityPreemptEps
    );
  }

  private zeroVelocity(): void {
    if (!this.lastCtx) return;
    this.lastCtx.setCommand('twist:lin_vel_x', 0);
    this.lastCtx.setCommand('twist:lin_vel_y', 0);
    this.lastCtx.setCommand('twist:ang_vel_z', 0);
  }

  private setPosture(biped: 0 | 1): void {
    this.lastPostureCmd = biped;
    this.lastCtx?.setCommand('posture:biped', biped);
  }

  public snapshot(): V038ControllerSnapshot {
    const state = this.currentState;
    const threshold = this.inCooldown ? this.cfg.idleCooldownS : this.cfg.idleTriggerS;
    const idleRemaining =
      this.cfg.autoIdleEnabled && (state === 'BIPED_IDLE' || state === 'CRAWL_IDLE')
        ? Math.max(0, threshold - this.idleElapsedS)
        : null;
    let progress: number | null = null;
    if (this.override === 'motion_biped' && this.motionBipedCtrl) progress = this.motionBipedCtrl.progress;
    else if (this.override === 'motion_crawl' && this.motionCrawlCtrl) progress = this.motionCrawlCtrl.progress;
    else if (this.override === 'recovery' && this.recoveryCtrl) progress = this.recoveryCtrl.progress;
    else if (this.override === 'getup' && this.getupCtrl) progress = this.getupCtrl.progress;
    else if ((this.override === 'startup_getup' || this.override === 'getdown') && this.getupGetdownCtrl) {
      progress = this.getupGetdownCtrl.progress;
    }
    return {
      fsm: {
        state,
        stateLabel: STATE_LABELS_ZH[state],
        lastTransition: this.lastTransition,
        note: this.eventNote,
        activeSkillCode: this.activeSkillCode,
        activeSkillLabel: this.activeSkillLabel,
        progress: progress === null ? null : Math.round(progress * 1000) / 1000,
        autoIdle: this.cfg.autoIdleEnabled,
        inCooldown: this.inCooldown,
        idleRemaining: idleRemaining === null ? null : Math.round(idleRemaining * 100) / 100,
        idleThreshold: threshold,
        autoRecovery: this.cfg.autoRecoveryEnabled,
        settleElapsed: Math.round(this.settleElapsedS * 100) / 100,
        settleTarget: this.cfg.autoRecoverySettleS,
        blending: this.blendLeft > 0,
        ready: this.ready,
        loadError: this.loadError,
      },
      safety: this.safety.snapshot(),
    };
  }
}
