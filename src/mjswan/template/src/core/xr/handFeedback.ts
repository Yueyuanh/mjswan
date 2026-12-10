import * as THREE from 'three';

export type HandAction = 'ball' | 'view' | 'reset';
export interface HandProgress { ball: number; view: number; reset: number }
const FINGERS = [
  { joint: 'thumb-tip', action: null },
  { joint: 'middle-finger-tip', action: 'ball' },
  { joint: 'ring-finger-tip', action: 'view' },
  { joint: 'pinky-finger-tip', action: 'reset' },
] as const;
const NEUTRAL = new THREE.Color(0xd7e8f5), PRESSING = new THREE.Color(0xffc44d);
const READY = new THREE.Color(0x55ffad), REJECTED = new THREE.Color(0xff546a);

/** Overlay the tracked joint spheres so feedback survives the brief labels fading. */
export class HandFeedback {
  readonly root = new THREE.Group();
  private readonly geometry = new THREE.SphereGeometry(0.0105, 12, 8);
  private readonly fingers = FINGERS.map(({ joint, action }) => {
    const sphere = new THREE.Mesh(this.geometry, new THREE.MeshBasicMaterial({ color: NEUTRAL,
      depthTest: false, depthWrite: false, toneMapped: false }));
    sphere.name = joint; sphere.renderOrder = 1002;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.014, 0.017, 48, 1, Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: PRESSING, side: THREE.DoubleSide,
        depthTest: false, depthWrite: false, toneMapped: false }));
    ring.renderOrder = 1003;
    this.root.add(sphere, ring);
    return { sphere, ring, joint, action };
  });
  private flash: { action: HandAction; accepted: boolean; until: number } | null = null;

  constructor() { this.root.name = 'Right-hand gesture feedback'; this.root.visible = false; }

  confirm(action: HandAction, accepted: boolean, time: number): void {
    this.flash = { action, accepted, until: time + 0.5 };
  }

  update(time: number, joints: ReadonlyMap<XRHandJoint, THREE.Vector3>, camera: THREE.Camera,
    progress: HandProgress): void {
    if (this.flash && time > this.flash.until) this.flash = null;
    this.root.visible = joints.size > 0;
    const active = (Object.keys(progress) as HandAction[]).reduce<HandAction | null>((best, action) =>
      progress[action] > (best ? progress[best] : 0) ? action : best, null);
    const facing = camera.getWorldQuaternion(new THREE.Quaternion());
    for (const { joint, action, sphere, ring } of this.fingers) {
      const point = joints.get(joint);
      sphere.visible = !!point; ring.visible = false;
      if (!point) continue;
      const selected = action ?? this.flash?.action ?? active;
      const amount = selected ? progress[selected] : 0;
      const flash = selected === this.flash?.action ? this.flash : null;
      sphere.position.copy(point);
      sphere.material.color.copy(flash ? flash.accepted ? READY : REJECTED : amount >= 1 ? READY : NEUTRAL);
      if (!flash && amount > 0 && amount < 1) sphere.material.color.lerp(PRESSING, Math.max(0.45, amount));
      sphere.scale.setScalar(amount >= 1 || flash ? 1.16 : 1);
      ring.visible = amount > 0 || !!flash;
      ring.position.copy(point); ring.quaternion.copy(facing);
      ring.material.color.copy(flash ? flash.accepted ? READY : REJECTED : amount >= 1 ? READY : PRESSING);
      ring.geometry.setDrawRange(0, flash ? 48 * 6 : Math.ceil(amount * 48) * 6);
    }
  }

  reset(): void { this.root.visible = false; this.flash = null; }

  dispose(): void {
    this.root.removeFromParent(); this.geometry.dispose();
    for (const { sphere, ring } of this.fingers) {
      sphere.material.dispose(); ring.geometry.dispose(); ring.material.dispose();
    }
  }
}
