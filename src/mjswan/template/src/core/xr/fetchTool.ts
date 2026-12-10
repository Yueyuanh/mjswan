import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { resolveBytes, type Bytes } from '../utils/bytes';
import { BALL_RADIUS, MIN_THROW_SPEED, PINCH_CLOSE, ResetGestures, ThrowGesture, approachSpeed, flightPoint, groundRoute, planThrow, type Flight } from './fetchMotion';
import { HandHints } from './handHints';
import { HandFeedback } from './handFeedback';
import { handBackPose } from './wristPose';
import { objectPose, applyObjectPose, linePose, applyLinePose, type FetchVisualState } from './scenePose';

export type FetchPhase = 'idle' | 'held' | 'flying' | 'chasing' | 'pickup' | 'returning' | 'aligning' | 'handoff';
export interface XrFetchConfig {
  model: Bytes;
  texture: Bytes;
  rootBody: string;
  carryBody: string;
  pitchJoint: string;
  yawJoint: string;
  /** Navigation axes in the root body's local frame, in three.js quaternion order. */
  bodyFrame(): readonly [number, number, number, number];
  canRun(): boolean;
  onDrive(forward: number, turn: number): void;
  onReset(): void;
  onRecenter(): void;
  onState?(phase: FetchPhase, reason?: string): void;
}
export interface FetchRobot {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  carry: THREE.Vector3;
  upright: boolean;
  speed: number;
  angularSpeed: number;
}
export interface FetchEnvironment {
  ground(x: number, z: number): number | null;
  robot(): FetchRobot | null;
}

/** A viewer prop: the policy still drives the robot, pickup is an explicit visual attachment. */
export class XrFetchTool {
  readonly root = new THREE.Group();
  readonly ball = new THREE.Group();
  readonly marker: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  readonly route: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  readonly arc: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly gesture = new ThrowGesture();
  private readonly shortcuts = new ResetGestures();
  private readonly hints = new HandHints();
  private readonly feedback = new HandFeedback();
  private readonly hand = new THREE.Vector3();
  private readonly handQuaternion = new THREE.Quaternion();
  private readonly palmBallRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  private leftTouchArmed = false;
  private readonly owner = new THREE.Vector3();
  private readonly ownerForward = new THREE.Vector3(0, 0, -1);
  private readonly returnPoint = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private phase: FetchPhase = 'idle';
  private flight: Flight | null = null;
  private elapsed = 0;
  private now = 0;
  private missing = 0;
  private stateSince = 0;
  private lastDrive = -Infinity;
  private speed = 0;
  private turn = 0;
  private bestDistance = Infinity;
  private bestHeading = Math.PI;
  private progressAt = 0;
  private lastRoute = -Infinity;
  private settledSince: number | null = null;
  private points: THREE.Vector3[] = [];
  private session: XRSession | null = null;
  private reference: XRReferenceSpace | null = null;
  private lastRig = new THREE.Matrix4();
  private tracking = false;
  private texture: THREE.Texture | null = null;
  private handoffLabel: THREE.Sprite | null = null;
  private disposed = false;
  private readonly pulses: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];

  constructor(private readonly config: XrFetchConfig, private readonly env: FetchEnvironment) {
    this.root.name = 'XR Fetch Tool';
    this.ball.name = 'Pokeball';
    this.root.add(this.ball, this.hints.root, this.feedback.root);
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.135, 64),
      new THREE.MeshBasicMaterial({ color: 0xffd43b, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
    this.marker.rotation.x = -Math.PI / 2;
    this.root.add(this.marker);
    this.route = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x56e5ff, transparent: true, opacity: 0.8 }));
    this.arc = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffd43b, transparent: true, opacity: 0.65 }));
    this.root.add(this.route, this.arc);
    for (let i = 0; i < 3; i++) {
      const pulse = new THREE.Mesh(new THREE.RingGeometry(0.08, 0.095, 48),
        new THREE.MeshBasicMaterial({ color: 0xffe477, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
      pulse.rotation.x = -Math.PI / 2;
      this.root.add(pulse); this.pulses.push(pulse);
    }
    this.hide();
  }

  async load(): Promise<void> {
    const [model, bytes] = await Promise.all([resolveBytes(this.config.model), resolveBytes(this.config.texture)]);
    const mesh = new OBJLoader().parse(new TextDecoder().decode(model));
    // OBJ coordinates are Z-up, matching the original MuJoCo asset.
    mesh.rotation.x = -Math.PI / 2;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    let texture: THREE.Texture;
    try { texture = await new THREE.TextureLoader().loadAsync(url); }
    catch (error) { this.disposeObject(mesh); throw error; }
    finally { URL.revokeObjectURL(url); }
    if (this.disposed) {
      texture.dispose(); this.disposeObject(mesh); return;
    }
    texture.colorSpace = THREE.SRGBColorSpace;
    this.texture = texture;
    mesh.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const old = Array.isArray(object.material) ? object.material : [object.material];
      old.forEach((m) => m.dispose());
      object.material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.3, metalness: 0.06 });
      object.castShadow = true;
    });
    this.ball.add(mesh);
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#12392eee'; ctx.beginPath(); ctx.roundRect(0, 0, 512, 128, 48); ctx.fill();
    ctx.fillStyle = '#c5ffe4'; ctx.font = '600 54px sans-serif'; ctx.textAlign = 'center';
    ctx.textBaseline = 'middle'; ctx.fillText('Take ball', 256, 64);
    const labelMap = new THREE.CanvasTexture(canvas); labelMap.colorSpace = THREE.SRGBColorSpace;
    this.handoffLabel = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelMap, transparent: true, depthTest: false, depthWrite: false }));
    this.handoffLabel.scale.set(0.24, 0.06, 1); this.handoffLabel.visible = false;
    this.root.add(this.handoffLabel);
    this.hints.load();
    this.root.visible = true;
  }

  get state(): FetchPhase { return this.phase; }
  get heldTarget(): THREE.Vector3 | null { return this.phase === 'held' && this.tracking ? this.ball.position : null; }

  visualState(): FetchVisualState {
    return { phase: this.phase, ball: objectPose(this.ball),
      marker: { ...objectPose(this.marker), color: this.marker.material.color.getHex() },
      route: linePose(this.route), arc: linePose(this.arc),
      pulses: this.pulses.map((pulse) => ({ ...objectPose(pulse), opacity: pulse.material.opacity })),
      label: this.handoffLabel ? objectPose(this.handoffLabel) : null };
  }

  applyVisualState(state: FetchVisualState | null): void {
    if (!state) { this.hide(); return; }
    applyObjectPose(this.ball, state.ball); applyObjectPose(this.marker, state.marker);
    this.marker.material.color.setHex(state.marker.color);
    applyLinePose(this.route, state.route); applyLinePose(this.arc, state.arc);
    this.pulses.forEach((pulse, i) => {
      const pose = state.pulses[i];
      if (pose) { applyObjectPose(pulse, pose); pulse.material.opacity = pose.opacity; }
    });
    if (this.handoffLabel) {
      if (state.label) applyObjectPose(this.handoffLabel, state.label);
      else this.handoffLabel.visible = false;
    }
  }

  cancel(reason = 'cancelled', keepBall = false): void {
    const moving = this.phase !== 'idle' && this.phase !== 'held';
    const keep = keepBall && this.ball.visible;
    this.phase = 'idle'; this.flight = null; this.points = [];
    this.gesture.reset(); this.speed = this.turn = 0; this.tracking = false;
    this.leftTouchArmed = false;
    this.hide();
    if (keep) {
      const floor = this.env.ground(this.ball.position.x, this.ball.position.z);
      if (floor !== null) {
        this.ball.position.y = floor + BALL_RADIUS;
        this.ball.visible = true;
        this.marker.position.copy(this.ball.position).y = floor + 0.012;
        this.marker.rotation.set(-Math.PI / 2, 0, 0); this.marker.scale.setScalar(1);
        this.marker.material.color.setHex(0xffd43b); this.marker.visible = true;
      }
    }
    if (moving) this.config.onDrive(0, 0);
    this.config.onState?.('idle', reason);
  }

  private hide(): void {
    this.ball.visible = this.marker.visible = this.route.visible = this.arc.visible = false;
    for (const pulse of this.pulses) pulse.visible = false;
    if (this.handoffLabel) this.handoffLabel.visible = false;
  }

  private change(phase: FetchPhase): void {
    this.phase = phase; this.stateSince = this.now;
    if (phase === 'held') this.leftTouchArmed = false;
    this.settledSince = null;
    this.bestDistance = Infinity; this.bestHeading = Math.PI; this.progressAt = this.now;
    this.config.onState?.(phase);
  }

  /** Uses current joint poses, never the previous frame's stale hand mesh. */
  update(frame: XRFrame | undefined, session: XRSession | null, reference: XRReferenceSpace | null,
    rig: THREE.Group, camera: THREE.Camera, dt: number, enabled: boolean): void {
    if (this.session !== session) {
      this.session?.removeEventListener('selectstart', this.select);
      this.session?.removeEventListener('visibilitychange', this.visibility);
      this.session?.removeEventListener('end', this.ended);
      this.session = session;
      session?.addEventListener('selectstart', this.select);
      session?.addEventListener('visibilitychange', this.visibility);
      session?.addEventListener('end', this.ended);
      this.cancel('session');
      this.shortcuts.reset(); this.hints.reset(); this.feedback.reset();
    }
    this.now += dt;
    this.reference = reference;
    const rigPosition = new THREE.Vector3().setFromMatrixPosition(rig.matrixWorld);
    const rigRotation = new THREE.Quaternion().setFromRotationMatrix(rig.matrixWorld);
    if (rigPosition.distanceTo(new THREE.Vector3().setFromMatrixPosition(this.lastRig)) > 0.15 ||
      rigRotation.angleTo(new THREE.Quaternion().setFromRotationMatrix(this.lastRig)) > 0.2) this.gesture.reset();
    this.lastRig.copy(rig.matrixWorld);
    if (!session || session.visibilityState !== 'visible') {
      if (this.phase !== 'idle') this.cancel('paused or unavailable');
      this.shortcuts.reset(); this.gesture.reset(); this.hints.reset(); this.feedback.reset();
      return;
    }
    camera.getWorldPosition(this.owner);
    const viewDirection = camera.getWorldDirection(new THREE.Vector3()).setY(0);
    if ((this.phase === 'idle' || this.phase === 'held') && viewDirection.lengthSq() > 0.04) {
      this.ownerForward.copy(viewDirection.normalize());
    }
    const returnPoint = this.owner.clone().addScaledVector(this.ownerForward, 0.55);
    if (Math.hypot(returnPoint.x - this.returnPoint.x, returnPoint.z - this.returnPoint.z) > 0.1 ||
      !['returning', 'aligning', 'handoff'].includes(this.phase)) this.returnPoint.copy(returnPoint);
    const source = Array.from(session.inputSources).find((s) => s.handedness === 'right' && s.hand);
    const left = Array.from(session.inputSources).find((s) => s.handedness === 'left' && s.hand);
    const pose = (name: XRHandJoint, side: 'left' | 'right' = 'right') => {
      const space = (side === 'right' ? source : left)?.hand?.get(name);
      return space && frame && reference ? frame.getJointPose?.(space, reference) : null;
    };
    const joint = (name: XRHandJoint, side: 'left' | 'right' = 'right') => {
      const tracked = pose(name, side)?.transform.position;
      return tracked ? new THREE.Vector3(tracked.x, tracked.y, tracked.z).applyMatrix4(rig.matrixWorld) : null;
    };
    const joints = new Map<XRHandJoint, THREE.Vector3>();
    for (const name of ['wrist', 'index-finger-phalanx-proximal', 'middle-finger-phalanx-proximal',
      'ring-finger-phalanx-proximal', 'pinky-finger-phalanx-proximal'] as const) {
      const point = joint(name); if (point) joints.set(name, point);
    }
    const wrist = joints.get('wrist'), indexKnuckle = joints.get('index-finger-phalanx-proximal');
    const pinkyKnuckle = joints.get('pinky-finger-phalanx-proximal');
    const palm = wrist && indexKnuckle && pinkyKnuckle ? handBackPose('right', wrist, indexKnuckle, pinkyKnuckle, this.owner) : null;
    this.hints.update(this.now, palm, joints, camera);
    const thumb = pose('thumb-tip'), middle = pose('middle-finger-tip');
    const ring = pose('ring-finger-tip'), pinky = pose('pinky-finger-tip');
    this.tracking = !!palm;
    const gap = (tip: XRJointPose | null | undefined) => thumb && tip ? Math.hypot(
      thumb.transform.position.x - tip.transform.position.x,
      thumb.transform.position.y - tip.transform.position.y,
      thumb.transform.position.z - tip.transform.position.z) : Infinity;
    const middleGap = gap(middle), ringGap = gap(ring), pinkyGap = gap(pinky);
    for (const [name, tracked] of [['thumb-tip', thumb], ['middle-finger-tip', middle],
      ['ring-finger-tip', ring], ['pinky-finger-tip', pinky]] as const) {
      if (tracked) {
        const p = tracked.transform.position;
        joints.set(name, new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(rig.matrixWorld));
      }
    }
    const showFeedback = () => {
      const shortcut = this.shortcuts.feedback(this.now);
      this.feedback.update(this.now, palm ? joints : new Map(), camera, {
        ball: enabled && this.config.canRun() && (this.phase === 'idle' || this.phase === 'held') ? this.gesture.progress(this.now) : 0,
        view: shortcut.action === 'view' ? shortcut.progress : 0,
        reset: shortcut.action === 'reset' ? shortcut.progress : 0,
      });
    };
    if (thumb && middle && ring && pinky) {
      const shortcut = this.shortcuts.sample(this.now, middleGap, ringGap, pinkyGap);
      if (shortcut) {
        this.feedback.confirm(shortcut, true, this.now);
        this.gesture.reset();
        if (shortcut === 'reset') { this.cancel('reset gesture'); this.config.onReset(); }
        else this.config.onRecenter();
        showFeedback();
        return;
      }
    } else this.shortcuts.reset();
    showFeedback();
    if (!enabled || !this.config.canRun()) {
      if (this.phase !== 'idle') this.cancel('paused or unavailable');
      this.gesture.reset(); return;
    }
    const robot = this.env.robot();
    if (!robot || !robot.upright) { if (this.phase !== 'idle') this.cancel('robot unavailable or fallen'); return; }
    if (this.phase === 'handoff' && !this.readyForHandoff(robot, 0.35)) {
      this.marker.visible = false;
      if (this.handoffLabel) this.handoffLabel.visible = false;
      this.change('returning'); this.buildRoute(robot.position, this.returnPoint); this.lastRoute = this.now;
    }
    if (palm) {
      this.hand.copy(palm.center).addScaledVector(palm.normal, -(BALL_RADIUS + 0.003));
      this.handQuaternion.copy(palm.quaternion);
      const ambiguous = !this.gesture.isArmed && middleGap <= PINCH_CLOSE &&
        Math.min(ringGap, pinkyGap) < middleGap + 0.004;
      if (!thumb || !middle || ambiguous) this.gesture.reset();
      // Observer locomotion must never contribute to a physical hand's throw speed.
      const localCenter = palm.center.clone().applyMatrix4(rig.matrixWorld.clone().invert());
      const result = thumb && middle && !ambiguous ? this.gesture.sample(this.now, localCenter, middleGap) : { summon: false, release: null };
      showFeedback();
      this.missing = 0;
      if (result.summon && this.phase === 'idle') { this.change('held'); this.ball.visible = true; }
      if (this.phase === 'held') {
        this.ball.position.copy(this.hand);
        this.ball.quaternion.copy(this.handQuaternion).multiply(this.palmBallRotation);
        if (this.dismissWithLeft((name) => joint(name, 'left'))) return;
        if (result.release && Math.hypot(result.release.x, result.release.z) >= MIN_THROW_SPEED) {
          const velocity = result.release.clone().applyQuaternion(rigRotation);
          const flight = planThrow(this.ball.position, velocity, this.owner, this.env.ground);
          if (flight && groundRoute(robot.position, flight.landing, this.env.ground)) {
            this.flight = flight; this.elapsed = 0;
            this.target.copy(flight.landing);
            this.change('flying'); this.arc.visible = true;
            this.feedback.confirm('ball', true, this.now);
            this.setLine(this.arc, Array.from({ length: 41 }, (_, i) => flightPoint(flight, flight.duration * i / 40)));
          } else {
            this.feedback.confirm('ball', false, this.now);
            this.config.onState?.('held', 'throw rejected: no safe outward landing route');
          }
        } else if (result.release) {
          this.feedback.confirm('ball', false, this.now);
          this.config.onState?.('held', `throw rejected: outward speed ${Math.hypot(result.release.x, result.release.z).toFixed(2)} m/s or swing too short`);
        }
      }
      // A direct touch also accepts the handoff on devices without a transient pointer.
      const index = pose('index-finger-tip');
      if (index && this.phase === 'handoff' && this.now - this.stateSince > 0.4) {
        const tip = new THREE.Vector3(index.transform.position.x, index.transform.position.y, index.transform.position.z).applyMatrix4(rig.matrixWorld);
        if (tip.distanceTo(this.ball.position) < 0.12 ||
          (this.handoffLabel && tip.distanceTo(this.handoffLabel.position) < 0.13)) this.accept();
      }
    } else {
      this.gesture.reset(); this.leftTouchArmed = false; this.missing += dt;
      if (this.phase === 'held') {
        this.ball.visible = false;
        if (this.missing > 1) this.cancel('hand tracking lost');
      }
    }
    if (this.phase === 'held' && this.tracking) this.ball.visible = true;
    if (this.phase === 'flying' && this.flight) {
      this.elapsed += dt;
      this.ball.position.copy(flightPoint(this.flight, this.elapsed));
      this.ball.rotateZ(dt * 7);
      if (this.elapsed >= this.flight.duration) {
        this.ball.position.copy(this.target); this.arc.visible = false;
        this.marker.rotation.set(-Math.PI / 2, 0, 0); this.marker.scale.setScalar(1);
        this.marker.material.color.setHex(0xffd43b);
        this.marker.position.set(this.target.x, this.target.y - BALL_RADIUS + 0.012, this.target.z);
        this.marker.visible = true; this.change('chasing'); this.buildRoute(robot.position, this.target);
      }
    }
    const age = this.now - this.stateSince;
    if (this.handoffLabel) this.handoffLabel.visible = this.phase === 'handoff';
    if (this.phase === 'chasing') {
      // A small vertical bounce settles without moving the landing target.
      this.ball.position.y = this.target.y + (age < 0.45 ? Math.sin(age / 0.45 * Math.PI) * 0.09 : 0);
      this.navigate(robot, this.target, dt, false);
    } else if (this.phase === 'pickup') {
      this.ball.position.lerpVectors(this.target, robot.carry, Math.min(1, age / 0.7));
      if (age > 0.8) {
        const approach = robot.position.clone().sub(this.owner).setY(0);
        if (approach.length() > 0.25) this.ownerForward.copy(approach.normalize());
        this.returnPoint.copy(this.owner).addScaledVector(this.ownerForward, 0.55);
        this.change('returning'); this.buildRoute(robot.position, this.returnPoint); this.lastRoute = this.now;
      }
    } else if (this.phase === 'returning') {
      this.ball.position.copy(robot.carry);
      if (this.now - this.lastRoute > 0.4) {
        const end = this.points[this.points.length - 1];
        if (!end || Math.hypot(end.x - this.returnPoint.x, end.z - this.returnPoint.z) > 0.08) {
          this.buildRoute(robot.position, this.returnPoint);
        } else if (!groundRoute(robot.position, this.returnPoint, this.env.ground)) this.cancel('route blocked');
        this.lastRoute = this.now;
      }
      if (this.phase === 'returning') this.navigate(robot, this.returnPoint, dt, true);
    } else if (this.phase === 'aligning') {
      this.ball.position.copy(robot.carry);
      if (Math.hypot(robot.position.x - this.returnPoint.x, robot.position.z - this.returnPoint.z) > 0.3) {
        this.change('returning'); this.buildRoute(robot.position, this.returnPoint); this.lastRoute = this.now;
      } else {
        const error = this.headingError(robot, this.owner);
        this.drive(0, Math.abs(error) < 0.1 ? 0 : THREE.MathUtils.clamp(error * 1.8, -0.7, 0.7), dt);
        if (this.readyForHandoff(robot, 0.3) && Math.abs(this.turn) < 0.02) {
          this.settledSince ??= this.now;
          if (this.now - this.settledSince >= 0.4) {
            this.config.onDrive(0, 0); this.speed = this.turn = 0;
            this.change('handoff');
          }
        } else this.settledSince = null;
        if (this.now - this.stateSince > 20) this.cancel('alignment timeout');
      }
    } else if (this.phase === 'handoff') {
      this.ball.position.copy(robot.carry);
      this.marker.position.copy(this.ball.position);
      this.marker.lookAt(this.owner);
      this.marker.scale.setScalar(1 + Math.sin(age * 4) * 0.15);
      this.marker.material.color.setHex(0x67ffcd);
      this.marker.visible = true;
      if (this.handoffLabel) this.handoffLabel.position.copy(this.ball.position).add(new THREE.Vector3(0, 0.22, 0));
    }
    showFeedback();
    const impact = (this.phase === 'chasing' && age < 1) || (this.phase === 'held' && this.tracking && age < 0.6);
    for (const [i, pulse] of this.pulses.entries()) {
      pulse.visible = impact;
      if (impact) {
        const t = (age + i * 0.22) % 1;
        pulse.position.copy(this.phase === 'held' ? this.ball.position : this.marker.position); pulse.position.y += i * 0.002;
        if (this.phase === 'held') {
          pulse.quaternion.copy(this.handQuaternion);
          pulse.scale.setScalar(0.55 + t * 0.35); pulse.material.opacity = (1 - t) * 0.6;
        } else {
          pulse.rotation.set(-Math.PI / 2, 0, 0);
          pulse.scale.setScalar(1 + t * 5); pulse.material.opacity = 1 - t;
        }
      }
    }
  }

  private setLine(line: THREE.Line, points: THREE.Vector3[]): void {
    line.geometry.dispose(); line.geometry = new THREE.BufferGeometry().setFromPoints(points);
  }
  private dismissWithLeft(joint: (name: XRHandJoint) => THREE.Vector3 | null): boolean {
    const points = (['thumb-tip', 'index-finger-tip', 'middle-finger-tip', 'ring-finger-tip',
      'pinky-finger-tip', 'middle-finger-phalanx-proximal'] as const).map(joint).filter((point) => point !== null);
    const wrist = joint('wrist'), index = joint('index-finger-phalanx-proximal'), pinky = joint('pinky-finger-phalanx-proximal');
    if (wrist && index && pinky) {
      const palm = handBackPose('left', wrist, index, pinky, this.owner);
      if (palm) points.push(palm.center);
    }
    if (!points.length) { this.leftTouchArmed = false; return false; }
    const distance = Math.min(...points.map((point) => point.distanceTo(this.ball.position)));
    if (distance > 0.11) this.leftTouchArmed = true;
    if (!this.leftTouchArmed || distance > BALL_RADIUS + 0.025 || this.now - this.stateSince < 0.15) return false;
    this.cancel('left hand dismissed ball');
    return true;
  }
  private buildRoute(start: THREE.Vector3, end: THREE.Vector3): void {
    const route = groundRoute(start, end, this.env.ground);
    if (!route) { this.cancel('route blocked'); return; }
    this.points = route;
    this.setLine(this.route, route); this.route.visible = true;
  }
  private navigate(robot: FetchRobot, destination: THREE.Vector3, dt: number, returning: boolean): void {
    const distance = Math.hypot(destination.x - robot.position.x, destination.z - robot.position.z);
    if (distance < this.bestDistance - 0.06) { this.bestDistance = distance; this.progressAt = this.now; }
    if (this.now - this.stateSince > 45 || distance > 8) { this.cancel('navigation timeout'); return; }
    const stopAt = returning ? 0.13 : 0.34;
    if (distance < stopAt) {
      this.config.onDrive(0, 0); this.speed = this.turn = 0;
      if (robot.speed > 0.13) return;
      this.route.visible = false;
      this.change(returning ? 'aligning' : 'pickup');
      return;
    }
    const error = this.headingError(robot, destination);
    if (Math.abs(error) < this.bestHeading - 0.08) { this.bestHeading = Math.abs(error); this.progressAt = this.now; }
    if (this.now - this.progressAt > 7) { this.cancel('navigation stalled'); return; }
    const desired = Math.abs(error) > 0.65 ? 0 : approachSpeed(distance, error, returning);
    this.drive(desired, THREE.MathUtils.clamp(error * 1.8, -0.7, 0.7), dt);
  }
  private headingError(robot: FetchRobot, destination: THREE.Vector3): number {
    const delta = destination.clone().sub(robot.position).setY(0).normalize();
    const forward = new THREE.Vector3(1, 0, 0).applyQuaternion(robot.quaternion).setY(0).normalize();
    return Math.atan2(forward.z * delta.x - forward.x * delta.z, forward.dot(delta));
  }
  private readyForHandoff(robot: FetchRobot, tolerance: number): boolean {
    const fromOwner = robot.position.clone().sub(this.owner).setY(0);
    return Math.hypot(robot.position.x - this.returnPoint.x, robot.position.z - this.returnPoint.z) < tolerance &&
      fromOwner.dot(this.ownerForward) > 0.3 && Math.abs(this.headingError(robot, this.owner)) < 0.22 &&
      robot.speed < 0.1 && robot.angularSpeed < 0.18;
  }
  private drive(speed: number, turn: number, dt: number): void {
    this.speed = speed === 0 ? 0 : this.speed + THREE.MathUtils.clamp(speed - this.speed, -0.65 * dt, 0.35 * dt);
    this.turn += THREE.MathUtils.clamp(turn - this.turn, -1.5 * dt, 1.5 * dt);
    if (this.now - this.lastDrive >= 0.04) { this.config.onDrive(this.speed, this.turn); this.lastDrive = this.now; }
  }
  private accept(): void {
    const robot = this.env.robot();
    if (!this.tracking || !robot || !this.readyForHandoff(robot, 0.35)) return;
    this.config.onDrive(0, 0); this.hide(); this.ball.visible = true;
    this.ball.position.copy(this.hand); this.gesture.reset(); this.change('held');
    this.ball.quaternion.copy(this.handQuaternion).multiply(this.palmBallRotation);
  }
  private select = (event: XRInputSourceEvent): void => {
    if (this.phase !== 'handoff' || this.now - this.stateSince < 0.4) return;
    const ref = event.frame.session === this.session ? this.reference : null;
    if (!ref) return;
    const pose = event.frame.getPose(event.inputSource.targetRaySpace, ref);
    if (!pose) return;
    const matrix = new THREE.Matrix4().fromArray(pose.transform.matrix).premultiply(this.lastRig);
    const ray = new THREE.Ray(new THREE.Vector3().setFromMatrixPosition(matrix), new THREE.Vector3(0, 0, -1).transformDirection(matrix));
    if (ray.intersectsSphere(new THREE.Sphere(this.ball.position, 0.14)) ||
      (this.handoffLabel && ray.intersectsSphere(new THREE.Sphere(this.handoffLabel.position, 0.14)))) this.accept();
  };
  private visibility = (): void => {
    if (this.session?.visibilityState !== 'visible') { this.cancel('session hidden'); this.shortcuts.reset(); this.hints.reset(); this.feedback.reset(); }
  };
  private ended = (): void => { this.cancel('session ended'); this.shortcuts.reset(); this.hints.reset(); this.feedback.reset(); };

  private disposeObject(root: THREE.Object3D): void {
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Line)) return;
      object.geometry.dispose();
      (Array.isArray(object.material) ? object.material : [object.material]).forEach((m) => m.dispose());
    });
  }
  dispose(): void {
    this.disposed = true; this.cancel('disposed');
    this.session?.removeEventListener('selectstart', this.select);
    this.session?.removeEventListener('visibilitychange', this.visibility);
    this.session?.removeEventListener('end', this.ended);
    this.hints.dispose(); this.feedback.dispose(); this.root.removeFromParent(); this.disposeObject(this.root); this.texture?.dispose();
    this.handoffLabel?.material.map?.dispose(); this.handoffLabel?.material.dispose();
  }
}
