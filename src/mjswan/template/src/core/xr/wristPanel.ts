import * as THREE from 'three';
import { radialHit, type PanelHit, type XrPanelConfig } from './panel';

const RADIUS = 0.18;
const LAUNCH_RADIUS = 0.045;

/** A left-wrist menu, with direct right-finger touch and visionOS transient input. */
export class WristPanel {
  readonly root = new THREE.Group();
  private config: XrPanelConfig | null = null;
  private session: XRSession | null = null;
  private readonly sources = new Map<THREE.XRHandSpace, XRInputSource>();
  private readonly listeners: Array<() => void> = [];
  private readonly canvas = document.createElement('canvas');
  private readonly texture: THREE.CanvasTexture;
  private readonly mesh: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private readonly guideCanvas = document.createElement('canvas');
  private readonly guideTexture: THREE.CanvasTexture;
  private readonly guide: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private initialOpenPending = false;
  private open = false;
  private page = 0;
  private action: string | null = null;
  private selected: PanelHit = null;
  private source: XRInputSource | null = null;
  private poking = false;
  private near = false;
  private ready = false;
  private touchArmed = false;
  private lastTime = 0;
  private pendingAction: string | null = null;
  private holdStarted = 0;
  private holdDuration = 0;
  private holdProgress = 0;
  private readonly target = new THREE.Object3D();
  private readonly previousRigInverse = new THREE.Matrix4();
  private readonly rigRotation = new THREE.Quaternion();
  private readonly head = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly local = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private readonly ray = new THREE.Ray();
  private readonly plane = new THREE.Plane();

  constructor(
    scene: THREE.Scene,
    private readonly rig: THREE.Group,
    private readonly camera: THREE.Camera,
    private readonly hands: THREE.XRHandSpace[],
    private readonly referenceSpace: () => XRReferenceSpace | null,
  ) {
    this.canvas.width = this.canvas.height = 1024;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.MeshBasicMaterial({
      map: this.texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    this.mesh.renderOrder = 1000;
    this.root.add(this.mesh);
    this.guideCanvas.width = 1280;
    this.guideCanvas.height = 720;
    this.guideTexture = new THREE.CanvasTexture(this.guideCanvas);
    this.guideTexture.colorSpace = THREE.SRGBColorSpace;
    this.guide = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.315), new THREE.MeshBasicMaterial({
      map: this.guideTexture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    this.guide.position.y = 0.365;
    this.guide.renderOrder = 1000;
    this.guide.visible = false;
    this.root.add(this.guide);
    this.root.visible = false;
    scene.add(this.root);
    for (const hand of hands) {
      const connected = (event: { data: XRInputSource }) => this.sources.set(hand, event.data);
      const disconnected = () => {
        const side = this.sources.get(hand)?.handedness;
        this.sources.delete(hand);
        if (side === 'left') this.suspend();
        else { this.release(); this.near = this.poking = this.touchArmed = false; }
      };
      hand.addEventListener('connected', connected);
      hand.addEventListener('disconnected', disconnected);
      this.listeners.push(() => {
        hand.removeEventListener('connected', connected);
        hand.removeEventListener('disconnected', disconnected);
      });
    }
  }

  get enabled(): boolean { return this.config !== null; }
  get recenterOnEntry(): boolean { return this.config?.recenterOnEntry === true; }

  /** Suppress physical contact only for the hand currently operating the menu. */
  suppresses(hand: number): boolean {
    return (this.near || this.action !== null || this.source !== null) &&
      this.sources.get(this.hands[hand])?.handedness === 'right';
  }

  configure(config: XrPanelConfig | null): void {
    this.hide();
    this.config = config?.pages.length ? config : null;
    this.page = 0;
    this.paintGuide();
    this.paint();
  }

  attach(session: XRSession | null): void {
    if (this.session) {
      this.session.removeEventListener('selectstart', this.onSelectStart);
      this.session.removeEventListener('selectend', this.onSelectEnd);
      this.session.removeEventListener('inputsourceschange', this.onSourcesChange);
      this.session.removeEventListener('visibilitychange', this.onVisibility);
      this.session.removeEventListener('end', this.onEnd);
    }
    this.hide();
    this.session = session;
    this.initialOpenPending = session !== null && this.config?.openOnEntry === true;
    if (session) {
      session.addEventListener('selectstart', this.onSelectStart);
      session.addEventListener('selectend', this.onSelectEnd);
      session.addEventListener('inputsourceschange', this.onSourcesChange);
      session.addEventListener('visibilitychange', this.onVisibility);
      session.addEventListener('end', this.onEnd);
    }
  }

  update(frame?: XRFrame, now = performance.now()): void {
    const left = this.hand('left');
    const wrist = left?.joints['wrist'];
    if (!this.config || !this.session || this.session.visibilityState !== 'visible' || left?.visible === false || !wrist?.visible) {
      this.suspend();
      return;
    }
    const dt = Math.min(0.1, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    if (this.ready) {
      this.matrix.multiplyMatrices(this.rig.matrixWorld, this.previousRigInverse);
      this.root.position.applyMatrix4(this.matrix);
      this.root.quaternion.premultiply(this.rigRotation.setFromRotationMatrix(this.matrix));
    }
    this.previousRigInverse.copy(this.rig.matrixWorld).invert();
    wrist.getWorldPosition(this.target.position);
    this.target.position.y += 0.07;
    if (this.initialOpenPending) {
      this.initialOpenPending = false;
      this.open = true;
      this.guide.visible = Boolean(this.config.guide?.length);
      this.paint();
    }
    this.camera.getWorldPosition(this.head);
    this.target.lookAt(this.head);
    // Keep the target still under the finger. A deliberate wrist move releases it.
    const movedAway = this.root.position.distanceTo(this.target.position) > 0.2;
    if (this.ready && movedAway) {
      this.release();
      this.near = this.poking = this.touchArmed = false;
    }
    if (!this.ready) {
      this.root.position.copy(this.target.position);
      this.root.quaternion.copy(this.target.quaternion);
    } else if (!this.near && !this.poking && !this.source) {
      const blend = 1 - Math.exp(-dt / 0.08);
      this.root.position.lerp(this.target.position, blend);
      this.root.quaternion.slerp(this.target.quaternion, blend);
    }
    this.mesh.scale.setScalar(this.open ? RADIUS : LAUNCH_RADIUS);
    this.root.updateMatrixWorld(true);
    this.root.visible = true;
    this.ready = true;

    if (this.source) {
      // A disappearing transient source must release a held drive button.
      const hit = frame ? this.rayHit(frame, this.source) : null;
      if (hit !== this.selected) this.release();
      else this.advanceHold(now);
      return;
    }
    const right = this.hand('right');
    const tip = right?.joints['index-finger-tip'];
    if (right?.visible === false || !tip?.visible) {
      this.near = false;
      this.poking = false;
      this.touchArmed = false;
      this.release();
      return;
    }
    tip.getWorldPosition(this.point);
    this.local.copy(this.point);
    this.root.worldToLocal(this.local);
    const hit = this.hit();
    this.near = hit !== null && Math.abs(this.local.z) < 0.055;
    if (this.local.z >= 0.04) this.touchArmed = true;
    else if (this.local.z < -0.018) this.touchArmed = false;
    const touching = hit !== null && this.local.z >= -0.008 && this.local.z < 0.018;
    if (!this.poking && this.touchArmed && touching && (this.open || this.lookingAtWrist())) {
      this.poking = true;
      this.touchArmed = false;
      this.press(hit);
    } else if (this.poking && (!this.near || hit !== this.selected)) {
      this.release();
      // A new press needs a withdrawal, so closing does not reopen underneath a finger.
      if (!this.near) this.poking = false;
    }
    if (this.poking && touching && hit === this.selected) this.advanceHold(now);
    else if (this.pendingAction) this.release();
  }

  private hand(side: XRHandedness): THREE.XRHandSpace | undefined {
    return this.hands.find((hand) => this.sources.get(hand)?.handedness === side);
  }

  private lookingAtWrist(): boolean {
    this.camera.getWorldDirection(this.direction);
    return this.direction.dot(this.point.copy(this.root.position).sub(this.head).normalize()) > 0.7;
  }

  private hit(): PanelHit {
    if (this.guide.visible && Math.abs(this.local.x) < 0.28 && this.local.y > 0.208 && this.local.y < 0.523) return 'guide';
    const radius = this.open ? RADIUS : LAUNCH_RADIUS;
    return radialHit(this.local.x / radius, this.local.y / radius, this.open);
  }

  private isRight(event: XRInputSourceEvent): boolean {
    const source = event.inputSource;
    if (source.handedness !== 'none') return source.handedness === 'right';
    const reference = this.referenceSpace();
    if (!source.gripSpace || !reference) return false;
    const pose = event.frame.getPose(source.gripSpace, reference);
    const right = this.hand('right')?.joints['index-finger-tip'];
    const left = this.hand('left')?.joints['index-finger-tip'];
    if (!pose || !right?.visible || !left?.visible) return false;
    this.point.setFromMatrixPosition(this.matrix.fromArray(pose.transform.matrix)).applyMatrix4(this.rig.matrixWorld);
    const distance = right.getWorldPosition(this.local).distanceTo(this.point);
    return distance < 0.15 && distance < left.getWorldPosition(this.local).distanceTo(this.point);
  }

  private rayHit(frame: XRFrame, source: XRInputSource): PanelHit {
    const reference = this.referenceSpace();
    if (!reference || !this.ready) return null;
    const pose = frame.getPose(source.targetRaySpace, reference);
    if (!pose) return null;
    this.matrix.fromArray(pose.transform.matrix).premultiply(this.rig.matrixWorld);
    this.ray.origin.setFromMatrixPosition(this.matrix);
    this.ray.direction.set(0, 0, -1).transformDirection(this.matrix);
    this.direction.set(0, 0, 1).applyQuaternion(this.root.quaternion);
    this.plane.setFromNormalAndCoplanarPoint(this.direction, this.root.position);
    if (!this.ray.intersectPlane(this.plane, this.point)) return null;
    this.local.copy(this.point);
    this.root.worldToLocal(this.local);
    return this.hit();
  }

  private onSelectStart = (event: XRInputSourceEvent): void => {
    if (!this.root.visible || !this.isRight(event) || this.source) return;
    const hit = this.rayHit(event.frame, event.inputSource);
    if (hit === null) return;
    this.release();
    this.source = event.inputSource;
    this.poking = true;
    this.touchArmed = false;
    this.press(hit);
  };

  private onSelectEnd = (event: XRInputSourceEvent): void => {
    if (this.source === event.inputSource) this.release();
  };

  private onSourcesChange = (event: XRInputSourcesChangeEvent): void => {
    if (this.source && [...event.removed].includes(this.source)) this.release();
  };

  private onVisibility = (): void => { if (this.session?.visibilityState !== 'visible') this.suspend(); };
  private onEnd = (): void => this.attach(null);

  private press(hit: PanelHit): void {
    this.selected = hit;
    if (hit === 'guide') {
      this.guide.visible = false;
    } else if (!this.open) {
      this.open = true;
    } else if (hit === 'close') {
      this.open = false;
      this.guide.visible = false;
      this.config?.onAction('stop', true);
    } else if (hit === 'page') {
      this.page = (this.page + 1) % this.config!.pages.length;
      this.config?.onAction('stop', true);
    } else {
      const button = typeof hit === 'number' ? this.config?.pages[this.page]?.buttons[hit] : null;
      const action = hit === 'stop' ? 'stop' : button?.id;
      if (action) {
        if (button?.holdSeconds && button.holdSeconds > 0) {
          this.pendingAction = action;
          this.holdStarted = performance.now();
          this.holdDuration = button.holdSeconds * 1000;
        } else {
          this.action = action;
          this.config?.onAction(action, true);
        }
      }
    }
    this.paint();
  }

  private release(): void {
    const action = this.action;
    const changed = action !== null || this.selected !== null || this.pendingAction !== null;
    this.action = null;
    this.pendingAction = null;
    this.holdProgress = 0;
    this.source = null;
    this.selected = null;
    if (action) this.config?.onAction(action, false);
    if (changed) this.paint();
  }

  private advanceHold(now: number): void {
    if (!this.pendingAction) return;
    const progress = Math.min(1, Math.max(0, (now - this.holdStarted) / this.holdDuration));
    if (progress < 1 && progress - this.holdProgress < 0.04) return;
    this.holdProgress = progress;
    if (progress === 1) {
      this.action = this.pendingAction;
      this.pendingAction = null;
      this.config?.onAction(this.action, true);
    }
    this.paint();
  }

  private suspend(): void {
    this.release();
    this.root.visible = false;
    this.ready = this.poking = this.near = this.touchArmed = false;
  }

  private hide(): void {
    this.suspend();
    this.guide.visible = false;
    this.open = false;
  }

  private paint(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 1024, 1024);
    ctx.save();
    ctx.translate(512, 512);
    const glass = ctx.createLinearGradient(-380, -512, 380, 512);
    glass.addColorStop(0, 'rgba(228, 243, 255, 0.48)');
    glass.addColorStop(0.4, 'rgba(65, 89, 116, 0.48)');
    glass.addColorStop(1, 'rgba(30, 48, 70, 0.64)');
    ctx.fillStyle = glass;
    ctx.beginPath(); ctx.arc(0, 0, 502, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(239, 249, 255, 0.7)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(0, 0, 502, 0, Math.PI * 2); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff'; ctx.font = '500 112px system-ui, sans-serif';
    ctx.shadowColor = 'rgba(13, 27, 44, 0.35)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
    if (!this.open) {
      ctx.fillText('OPEN', 0, 0);
    } else {
      for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4 - Math.PI / 2;
        const button = this.config?.pages[this.page]?.buttons[i];
        ctx.beginPath();
        ctx.arc(0, 0, 495, angle - Math.PI / 8 + 0.012, angle + Math.PI / 8 - 0.012);
        ctx.arc(0, 0, 318, angle + Math.PI / 8 - 0.012, angle - Math.PI / 8 + 0.012, true);
        ctx.closePath();
        ctx.fillStyle = button?.id === this.action ? 'rgba(73, 171, 255, 0.62)' : 'rgba(236, 246, 255, 0.13)'; ctx.fill();
        ctx.strokeStyle = 'rgba(241, 248, 255, 0.18)'; ctx.lineWidth = 2; ctx.stroke();
        if (this.selected === i && this.holdProgress > 0) {
          ctx.strokeStyle = '#b5e2ff'; ctx.lineWidth = 12;
          ctx.beginPath();
          ctx.arc(0, 0, 485, angle - Math.PI / 8, angle - Math.PI / 8 + Math.PI / 4 * this.holdProgress);
          ctx.stroke();
        }
        ctx.fillStyle = button ? '#ffffff' : '#72818d';
        ctx.font = '500 43px system-ui, sans-serif';
        ctx.fillText(button?.label ?? '', Math.cos(angle) * 403, Math.sin(angle) * 403, 250);
      }
      ctx.fillStyle = 'rgba(242, 249, 255, 0.12)';
      ctx.beginPath(); ctx.arc(0, 0, 103, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffb5b8'; ctx.font = '400 110px system-ui, sans-serif'; ctx.fillText('×', 0, -4);
      ctx.fillStyle = '#dbf1ff'; ctx.font = '600 43px system-ui, sans-serif';
      ctx.fillText(`${this.config?.pages[this.page]?.label ?? ''} >`, 0, -215, 350);
      ctx.fillStyle = '#ffe2b6'; ctx.fillText('STOP', 0, 215);
    }
    ctx.restore();
    this.texture.needsUpdate = true;
  }

  private paintGuide(): void {
    const ctx = this.guideCanvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 1280, 720);
    const glass = ctx.createLinearGradient(0, 0, 1280, 720);
    glass.addColorStop(0, 'rgba(124, 152, 182, 0.78)');
    glass.addColorStop(1, 'rgba(28, 47, 69, 0.8)');
    ctx.fillStyle = glass;
    ctx.beginPath(); ctx.roundRect(3, 3, 1274, 714, 48); ctx.fill();
    ctx.strokeStyle = 'rgba(240, 249, 255, 0.55)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = '#e5f5ff'; ctx.font = '600 52px system-ui, "PingFang SC", sans-serif';
    ctx.fillText('VR 新手教程', 48, 76);
    ctx.fillStyle = '#ffffff'; ctx.font = '400 34px system-ui, "PingFang SC", sans-serif';
    for (const [i, line] of (this.config?.guide ?? []).slice(0, 7).entries()) {
      ctx.fillText(`${i + 1}. ${line}`, 48, 145 + i * 68, 1184);
    }
    ctx.fillStyle = '#e0f1ff'; ctx.font = '500 36px system-ui, "PingFang SC", sans-serif';
    ctx.fillText('轻触卡片，或看着它捏合，即可收起教程。', 48, 665, 1184);
    this.guideTexture.needsUpdate = true;
  }

  dispose(): void {
    this.attach(null);
    for (const remove of this.listeners) remove();
    this.root.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
    this.guide.geometry.dispose();
    this.guide.material.dispose();
    this.guideTexture.dispose();
    this.sources.clear();
  }
}
