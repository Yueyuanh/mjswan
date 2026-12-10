import * as THREE from 'three';

export interface HandBackPose {
  center: THREE.Vector3;
  normal: THREE.Vector3;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  facing: number;
}

/** Knuckle order defines the dorsal normal, independently of joint rotations. */
export function handBackPose(side: 'left' | 'right', wrist: THREE.Vector3, index: THREE.Vector3,
  pinky: THREE.Vector3, head: THREE.Vector3): HandBackPose | null {
  const a = index.clone().sub(wrist), b = pinky.clone().sub(wrist);
  const normal = a.clone().cross(b);
  if (a.length() < 0.025 || b.length() < 0.025 || normal.lengthSq() < 1e-8) return null;
  normal.normalize();
  if (side === 'right') normal.negate();
  const middle = index.clone().add(pinky).multiplyScalar(0.5);
  const up = middle.clone().sub(wrist).normalize();
  const right = up.clone().cross(normal).normalize();
  up.crossVectors(normal, right).normalize();
  const center = wrist.clone().lerp(middle, 0.55);
  const position = center.clone().addScaledVector(normal, 0.03);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, normal));
  const facing = normal.dot(head.clone().sub(position).normalize());
  return { center, normal, position, quaternion, facing };
}
