import * as THREE from 'three';
import type { HandBackPose } from './wristPose';

export const FINGER_HINTS = [
  { joint: 'index-finger-phalanx-proximal', label: 'Select', side: -1, lift: 0.06 },
  { joint: 'middle-finger-phalanx-proximal', label: 'Ball / Throw', side: -1, lift: 0.015 },
  { joint: 'ring-finger-phalanx-proximal', label: 'Reset view', side: 1, lift: 0.06 },
  { joint: 'pinky-finger-phalanx-proximal', label: 'Reset', side: 1, lift: 0.015 },
] as const;

export class HandHintVisibility {
  private ready = true;
  private lookingSince: number | null = null;
  private awaySince: number | null = null;
  private shownAt = -Infinity;

  reset(): void {
    this.ready = true; this.lookingSince = this.awaySince = null; this.shownAt = -Infinity;
  }

  sample(time: number, looking: boolean): number {
    if (!looking) {
      this.lookingSince = null; this.awaySince ??= time;
      if (time - this.awaySince >= 0.35) { this.ready = true; this.shownAt = -Infinity; }
      return 0;
    }
    this.awaySince = null; this.lookingSince ??= time;
    if (this.ready && time - this.lookingSince >= 0.15) { this.ready = false; this.shownAt = time; }
    const age = time - this.shownAt;
    return Math.max(0, Math.min(1, age / 0.12, (2.2 - age) / 0.35));
  }
}

/** Brief billboards stay tied to the finger joints, without continuous eye tracking. */
export class HandHints {
  readonly root = new THREE.Group();
  private readonly visibility = new HandHintVisibility();
  private readonly labels: { sprite: THREE.Sprite; line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial> }[] = [];

  constructor() {
    this.root.name = 'Right-hand finger hints'; this.root.visible = false;
  }

  load(): void {
    for (const hint of FINGER_HINTS) {
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 80;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#142d43ed'; ctx.beginPath(); ctx.roundRect(2, 2, 316, 76, 26); ctx.fill();
      ctx.strokeStyle = '#a5d8ff'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.font = '500 34px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(hint.label, 160, 41, 290);
      const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true,
        depthTest: false, depthWrite: false, toneMapped: false }));
      sprite.name = hint.label; sprite.scale.set(0.082, 0.0205, 1); sprite.renderOrder = 1001;
      const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0xa5d8ff, transparent: true,
        depthTest: false, depthWrite: false, toneMapped: false }));
      line.renderOrder = 1000; this.root.add(sprite, line); this.labels.push({ sprite, line });
    }
  }

  update(time: number, pose: HandBackPose | null, joints: ReadonlyMap<XRHandJoint, THREE.Vector3>, camera: THREE.Camera): void {
    const head = camera.getWorldPosition(new THREE.Vector3());
    const looking = !!pose && pose.facing > 0.55 && head.distanceTo(pose.center) < 1 &&
      camera.getWorldDirection(new THREE.Vector3()).dot(pose.center.clone().sub(head).normalize()) > 0.9;
    const opacity = this.visibility.sample(time, looking);
    this.root.visible = opacity > 0;
    if (!pose || !this.root.visible) return;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(pose.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(pose.quaternion);
    this.labels.forEach(({ sprite, line }, i) => {
      const hint = FINGER_HINTS[i], anchor = joints.get(hint.joint);
      sprite.visible = line.visible = !!anchor;
      if (!anchor) return;
      sprite.position.copy(anchor).addScaledVector(pose.normal, 0.025)
        .addScaledVector(right, hint.side * 0.075).addScaledVector(up, hint.lift);
      sprite.material.opacity = opacity; line.material.opacity = opacity * 0.6;
      const positions = line.geometry.getAttribute('position');
      const start = anchor.clone().addScaledVector(pose.normal, 0.015);
      positions.setXYZ(0, start.x, start.y, start.z);
      positions.setXYZ(1, sprite.position.x, sprite.position.y, sprite.position.z);
      positions.needsUpdate = true;
      line.geometry.computeBoundingSphere();
    });
  }

  reset(): void { this.root.visible = false; this.visibility.reset(); }

  dispose(): void {
    this.root.removeFromParent();
    for (const { sprite, line } of this.labels) {
      sprite.material.map?.dispose(); sprite.material.dispose(); line.geometry.dispose(); line.material.dispose();
    }
    this.labels.length = 0;
  }
}
