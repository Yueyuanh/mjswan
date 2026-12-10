import * as THREE from 'three';
import { expect, it } from 'vitest';
import { handBackPose } from '../wristPose';

const wrist = new THREE.Vector3(-0.3, 1.1, -0.4);
const index = wrist.clone().add(new THREE.Vector3(0.026, 0.075, 0));
const pinky = wrist.clone().add(new THREE.Vector3(-0.026, 0.075, 0));
const head = new THREE.Vector3(0, 1.6, 0);

it('places a correctly oriented menu three centimetres above the left hand back', () => {
  const pose = handBackPose('left', wrist, index, pinky, head)!;
  expect(pose.position.x).toBeCloseTo(wrist.x);
  expect(pose.position.y - wrist.y).toBeCloseTo(0.075 * 0.55);
  expect(pose.position.z - wrist.z).toBeCloseTo(0.03);
  expect(new THREE.Vector3(0, 0, 1).applyQuaternion(pose.quaternion).z).toBeCloseTo(1);
  expect(pose.facing).toBeGreaterThan(0.35);
});

it('distinguishes the back from the palm after rotating the tracked hand', () => {
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const flip = (point: THREE.Vector3) => point.clone().sub(wrist).applyQuaternion(rotation).add(wrist);
  expect(handBackPose('left', wrist, flip(index), flip(pinky), head)!.facing).toBeLessThan(0);
});

it('rejects incomplete or collapsed hand geometry', () => {
  expect(handBackPose('left', wrist, wrist, pinky, head)).toBeNull();
  expect(handBackPose('left', wrist, index, index, head)).toBeNull();
});


it('places the right palm on the opposite side of its hand-back normal at any rotation', () => {
  const base = handBackPose('right', wrist, pinky, index, head)!;
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.7, -0.4, 1.1));
  const rotate = (point: THREE.Vector3) => point.clone().sub(wrist).applyQuaternion(turn).add(wrist);
  const pose = handBackPose('right', wrist, rotate(pinky), rotate(index), head)!;
  expect(pose.normal.distanceTo(base.normal.clone().applyQuaternion(turn))).toBeLessThan(1e-6);
  expect(pose.center.distanceTo(rotate(base.center))).toBeLessThan(1e-6);
  const ball = pose.center.clone().addScaledVector(pose.normal, -0.048);
  expect(ball.clone().sub(pose.center).dot(pose.normal)).toBeCloseTo(-0.048);
});
