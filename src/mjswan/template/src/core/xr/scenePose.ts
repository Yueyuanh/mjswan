import * as THREE from 'three';

export interface ObjectPose {
  visible: boolean;
  position: number[];
  quaternion: number[];
  scale: number[];
}

export interface FetchVisualState {
  phase: string;
  ball: ObjectPose;
  marker: ObjectPose & { color: number };
  route: { visible: boolean; points: number[] };
  arc: { visible: boolean; points: number[] };
  pulses: (ObjectPose & { opacity: number })[];
  label: ObjectPose | null;
}

/** Model coordinates and a three.js world-space eye, independent of network transport. */
export interface ScenePose {
  qpos: number[];
  immersive: boolean;
  view: { world: number[]; projection: number[] };
  fetch: FetchVisualState | null;
}

export function objectPose(object: THREE.Object3D): ObjectPose {
  return { visible: object.visible, position: object.position.toArray(),
    quaternion: object.quaternion.toArray(), scale: object.scale.toArray() };
}

export function applyObjectPose(object: THREE.Object3D, pose: ObjectPose): void {
  object.visible = pose.visible; object.position.fromArray(pose.position);
  object.quaternion.fromArray(pose.quaternion); object.scale.fromArray(pose.scale);
}

export function linePose(line: THREE.Line): { visible: boolean; points: number[] } {
  const positions = line.geometry.getAttribute('position');
  return { visible: line.visible, points: positions ? Array.from(positions.array) : [] };
}

export function applyLinePose(line: THREE.Line, pose: { visible: boolean; points: number[] }): void {
  line.visible = pose.visible;
  const positions = line.geometry.getAttribute('position');
  if (positions?.count * 3 === pose.points.length) {
    (positions.array as Float32Array).set(pose.points); positions.needsUpdate = true;
  } else line.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pose.points, 3));
  line.geometry.computeBoundingSphere();
}
