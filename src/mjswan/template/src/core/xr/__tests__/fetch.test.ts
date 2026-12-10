import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ResetGestures, ThrowGesture, flightPoint, groundRoute, planThrow, approachSpeed } from '../fetchMotion';
import { XrFetchTool, type FetchPhase } from '../fetchTool';

const ground = () => 0;

describe('throw intent and bounded flight', () => {
  it('requires an open hand, a deliberate close, and a tracked release', () => {
    const gesture = new ThrowGesture();
    const sample = (t: number, gap: number, x = 0) => gesture.sample(t, new THREE.Vector3(x, 1, 0), gap);
    expect(sample(0, 0.01).summon).toBe(false);
    expect(sample(0.2, 0.01).summon).toBe(false);
    sample(0.22, 0.06);
    sample(0.24, 0.01);
    for (let i = 1; i <= 7; i++) expect(sample(0.24 + i * 0.02, 0.01).summon).toBe(false);
    expect(sample(0.4, 0.01).summon).toBe(true);
    sample(0.42, 0.01, 0.04); sample(0.44, 0.01, 0.1);
    expect(sample(0.46, 0.06, 0.16).release).toBeNull();
    sample(0.48, 0.06, 0.2);
    expect(sample(0.5, 0.06, 0.24).release!.x).toBeGreaterThan(1.15);
    expect(sample(0.52, 0.06, 0.24).release).toBeNull();
    gesture.reset();
    expect(sample(0.5, 0.06, 3).release).toBeNull();
  });

  it('keeps the full parabola and landing inside five metres even for very fast throws', () => {
    for (const speed of [1.2, 3, 6, 30]) {
      const start = new THREE.Vector3(0.3, 1.2, 0.2);
      const flight = planThrow(start, new THREE.Vector3(speed, speed, -speed), new THREE.Vector3(), ground)!;
      expect(flight).not.toBeNull();
      expect(flightPoint(flight, 0).distanceTo(start)).toBeLessThan(1e-8);
      expect(flightPoint(flight, flight.duration).distanceTo(flight.landing)).toBeLessThan(1e-6);
      for (let i = 0; i <= 100; i++) {
        const p = flightPoint(flight, flight.duration * i / 100);
        expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(4.701);
        expect(p.y).toBeGreaterThanOrEqual(0.0449);
      }
    }
    expect(planThrow(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.1, 2, 0), new THREE.Vector3(), ground)).toBeNull();
  });

  it('refuses missing floors and steep routes, and brakes near the target or before a turn', () => {
    expect(groundRoute(new THREE.Vector3(), new THREE.Vector3(3, 0, 0), (x) => x > 1 ? null : 0)).toBeNull();
    expect(groundRoute(new THREE.Vector3(), new THREE.Vector3(3, 0, 0), (x) => x > 1 ? 0.4 : 0)).toBeNull();
    expect(approachSpeed(0.3, 0, false)).toBeLessThan(approachSpeed(2, 0, false));
    expect(approachSpeed(2, Math.PI, false)).toBe(0);
  });
});

function setup() {
  let forward = 0, turn = 0;
  const position = new THREE.Vector3(0.9, 0.5, 0), quaternion = new THREE.Quaternion();
  const hand = new THREE.Vector3(0.25, 1.1, 0), handRotation = new THREE.Quaternion();
  const phases: FetchPhase[] = [];
  let upright = true, blocked = false, enabled = true, tracked = true, accepting = false;
  let middleGap = 0.06, ringGap = 0.15, pinkyGap = 0.15;
  let left: 'absent' | 'far' | 'near' = 'absent';
  const missing = new Set<string>();
  const onReset = vi.fn(), onRecenter = vi.fn();
  const carry = () => position.clone().add(new THREE.Vector3(0.17, 0.2, 0).applyQuaternion(quaternion));
  const tool = new XrFetchTool({
    model: new ArrayBuffer(0), texture: new ArrayBuffer(0),
    bodyFrame: () => [0, 0, 0, 1], rootBody: '', carryBody: '', pitchJoint: '', yawJoint: '',
    canRun: () => enabled, onReset, onRecenter,
    onDrive: (v, w) => { forward = v; turn = w; }, onState: (phase) => phases.push(phase),
  }, { ground: () => blocked ? null : 0, robot: () => ({ position, quaternion, upright,
    speed: Math.abs(forward), angularSpeed: Math.abs(turn),
    carry: carry() }) });
  const rig = new THREE.Group(), camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.6, 0); rig.add(camera); rig.updateMatrixWorld(true);
  const names = ['wrist', 'thumb-tip', 'index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip',
    'index-finger-phalanx-proximal', 'middle-finger-phalanx-proximal', 'ring-finger-phalanx-proximal', 'pinky-finger-phalanx-proximal'];
  const session = Object.assign(new EventTarget(), { visibilityState: 'visible', inputSources: ['left', 'right'].map((side) => ({
    handedness: side, hand: new Map(names.map((name) => [name, `${side}:${name}`])),
  })) }) as unknown as XRSession;
  const ref = {} as XRReferenceSpace;
  const frame = { getJointPose: (space: string) => {
    const [side, name] = space.split(':');
    if (side === 'left') {
      if (left === 'absent') return null;
      const point = (left === 'near' ? tool.ball.position : new THREE.Vector3(-1, 1, 0)).clone()
        .applyMatrix4(rig.matrixWorld.clone().invert());
      return { transform: { position: point } };
    }
    if (!tracked || missing.has(name)) return null;
    const local: Record<string, number[]> = {
      wrist: [-0.044, 0, 0],
      'index-finger-phalanx-proximal': [0.036, 0, 0.026],
      'middle-finger-phalanx-proximal': [0.036, 0, 0],
      'ring-finger-phalanx-proximal': [0.036, 0, -0.012],
      'pinky-finger-phalanx-proximal': [0.036, 0, -0.026],
      'thumb-tip': [0.1, 0, middleGap], 'middle-finger-tip': [0.1, 0, 0],
      'ring-finger-tip': [0.1, ringGap, middleGap], 'pinky-finger-tip': [0.1 - pinkyGap, 0, middleGap],
      'index-finger-tip': [0.1, 0, 0.026],
    };
    const point = accepting && name === 'index-finger-tip' ?
      tool.ball.position.clone().applyMatrix4(rig.matrixWorld.clone().invert()) :
      new THREE.Vector3().fromArray(local[name]).applyQuaternion(handRotation).add(hand);
    return { transform: { position: point } };
  } } as unknown as XRFrame;
  const tick = (count = 1) => {
    for (let i = 0; i < count; i++) {
      quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn * 0.02));
      position.addScaledVector(new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion), forward * 0.02);
      tool.update(frame, session, ref, rig, camera, 0.02, true);
    }
  };
  const summon = () => { middleGap = 0.06; tick(2); middleGap = 0.01; tick(12); };
  const toss = () => { for (let i = 0; i < 5; i++) { hand.x += 0.05; tick(); } middleGap = 0.06; hand.x += 0.05; tick(3); };
  return { tool, tick, summon, toss, phases, rig, session, camera, position, quaternion, hand, handRotation, onReset, onRecenter, carry,
    setTracking: (v: boolean) => { tracked = v; }, setUpright: (v: boolean) => { upright = v; },
    accept: () => { accepting = true; tick(); }, setBlocked: (v: boolean) => { blocked = v; },
    command: () => [forward, turn], setEnabled: (v: boolean) => { enabled = v; },
    setShortcut: (value: string | null) => { ringGap = value === 'ring-finger-tip' ? 0.01 : 0.15; pinkyGap = value === 'pinky-finger-tip' ? 0.01 : 0.15; },
    setNeighborGap: (value: number) => { ringGap = pinkyGap = value; },
    setMissing: (name: string) => { missing.add(name); }, setLeft: (value: typeof left) => { left = value; },
    setMiddleGap: (value: number) => { middleGap = value; } };
}

it('completes summon, throw, approach, pickup, return and deliberate handoff', () => {
  const s = setup();
  s.summon(); expect(s.tool.state).toBe('held');
  s.toss(); expect(s.tool.state).toBe('flying');
  for (let i = 0; i < 2500 && s.tool.state !== 'handoff'; i++) s.tick();
  expect(s.phases).toEqual(expect.arrayContaining(['flying', 'chasing', 'pickup', 'returning', 'aligning', 'handoff']));
  expect(s.tool.state).toBe('handoff'); expect(s.command()).toEqual([0, 0]);
  const facing = new THREE.Vector3(1, 0, 0).applyQuaternion(s.quaternion).setY(0).normalize();
  expect(facing.dot(s.camera.position.clone().sub(s.position).setY(0).normalize())).toBeGreaterThan(Math.cos(0.22));
  expect(Math.hypot(s.position.x, s.position.z)).toBeLessThan(0.7);
  expect(s.tool.ball.position.distanceTo(s.carry())).toBeLessThan(1e-6);
  s.tick(25); s.accept(); expect(s.tool.state).toBe('held');
  expect(s.tool.heldTarget).not.toBeNull();
  s.tool.dispose();
});

it('does not throw after a tracking gap or observer relocation and stops on a fall', () => {
  const s = setup(); s.summon();
  s.setTracking(false); s.tick(10); s.setTracking(true); s.toss();
  expect(s.tool.state).toBe('held');
  s.summon(); s.rig.position.x = 2; s.rig.updateMatrixWorld(true); s.toss();
  expect(s.tool.state).toBe('held');
  s.summon(); s.toss(); expect(s.tool.state).toBe('flying');
  s.tick(100); s.setUpright(false); s.tick();
  expect(s.tool.state).toBe('idle'); expect(s.command()).toEqual([0, 0]);
  s.tool.dispose();
});

it('stops immediately on session visibility loss, without waiting for another XR frame', () => {
  const s = setup(); s.summon(); s.toss(); s.tick(100);
  expect(s.tool.state).toBe('chasing');
  Object.assign(s.session, { visibilityState: 'hidden' });
  s.session.dispatchEvent(new Event('visibilitychange'));
  expect(s.tool.state).toBe('idle'); expect(s.command()).toEqual([0, 0]);
  s.tool.dispose();
});

it('stays stopped when a returning route becomes unavailable', () => {
  const s = setup(); s.summon(); s.toss();
  for (let i = 0; i < 2000 && s.tool.state !== 'returning'; i++) s.tick();
  expect(s.tool.state).toBe('returning');
  s.setBlocked(true); s.tick(25);
  expect(s.tool.state).toBe('idle'); expect(s.command()).toEqual([0, 0]);
  s.tool.dispose();
});

it('keeps an explicitly stopped ball on the floor and allows summoning it again', () => {
  const s = setup(); s.summon(); s.toss(); s.tick(100);
  s.tool.cancel('operator', true);
  expect(s.tool.state).toBe('idle'); expect(s.command()).toEqual([0, 0]);
  expect(s.tool.ball.visible).toBe(true); expect(s.tool.ball.position.y).toBeCloseTo(0.045);
  s.summon(); expect(s.tool.state).toBe('held');
  s.tool.dispose();
});


it('withdraws the handoff if the owner moves away or the robot turns its back', () => {
  const s = setup(); s.summon(); s.toss();
  for (let i = 0; i < 2500 && s.tool.state !== 'handoff'; i++) s.tick();
  expect(s.tool.state).toBe('handoff');
  s.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
  s.accept(); expect(s.tool.state).toBe('aligning');
  for (let i = 0; i < 1500 && s.tool.state !== 'handoff'; i++) s.tick();
  expect(s.tool.state).toBe('handoff');
  s.camera.position.x += 1; s.rig.updateMatrixWorld(true); s.tick();
  expect(s.tool.state).toBe('returning');
  s.tool.dispose();
});

it('keeps reset shortcuts available while paused and requires release after each action', () => {
  const s = setup(); s.setEnabled(false); s.tick(2);
  s.setShortcut('pinky-finger-tip'); s.tick(40);
  expect(s.onReset).toHaveBeenCalledTimes(1); expect(s.tool.state).toBe('idle');
  s.tick(100); expect(s.onReset).toHaveBeenCalledTimes(1);
  s.setShortcut(null); s.tick(2); s.setShortcut('ring-finger-tip'); s.tick(40);
  expect(s.onRecenter).toHaveBeenCalledTimes(1);
  s.tool.dispose();
});

it('rejects ambiguous, interrupted and already-closed reset gestures', () => {
  const gesture = new ResetGestures();
  expect(gesture.sample(0, 0.06, 0.06, 0.01)).toBeNull();
  expect(gesture.sample(1, 0.06, 0.06, 0.01)).toBeNull();
  gesture.sample(1.1, 0.06, 0.06, 0.06);
  gesture.sample(1.2, 0.06, 0.06, 0.01);
  expect(gesture.sample(2, 0.06, 0.01, 0.01)).toBeNull();
  gesture.sample(2.1, 0.06, 0.06, 0.01);
  gesture.reset();
  expect(gesture.sample(3, 0.06, 0.06, 0.01)).toBeNull();
});


it('throws with relaxed neighbouring fingers and missing nonessential fingertips', () => {
  const s = setup(); s.setNeighborGap(0.027); s.summon();
  expect(s.tool.state).toBe('held');
  s.setMissing('ring-finger-tip'); s.setMissing('pinky-finger-tip'); s.tick(5);
  expect(s.tool.ball.visible).toBe(true);
  s.toss(); expect(s.tool.state).toBe('flying'); s.tool.dispose();
});

it('keeps the ball on the palm when the wrist rotates', () => {
  const s = setup(); s.summon();
  expect(s.tool.ball.position.distanceTo(s.hand.clone().add(new THREE.Vector3(0, 0.048, 0)))).toBeLessThan(1e-6);
  expect(new THREE.Vector3(0, 1, 0).applyQuaternion(s.tool.ball.quaternion).y).toBeCloseTo(1);
  s.handRotation.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2); s.tick();
  expect(s.tool.ball.position.distanceTo(s.hand.clone().add(new THREE.Vector3(0, 0, 0.048)))).toBeLessThan(1e-6);
  expect(new THREE.Vector3(0, 1, 0).applyQuaternion(s.tool.ball.quaternion).z).toBeCloseTo(1);
  expect(s.tool.state).toBe('held'); s.tool.dispose();
});

it('allows a fresh left-hand touch to dismiss a held ball and summon it again', () => {
  const s = setup(); s.setLeft('near'); s.summon(); s.tick(20);
  expect(s.tool.state).toBe('held');
  s.setLeft('far'); s.tick(); s.setTracking(false); s.tick();
  s.setLeft('near'); s.setTracking(true); s.tick();
  expect(s.tool.state).toBe('held');
  s.setLeft('far'); s.tick(); s.setLeft('near'); s.tick();
  expect(s.tool.state).toBe('idle'); expect(s.tool.ball.visible).toBe(false);
  s.tick(20); expect(s.tool.state).toBe('idle');
  s.setLeft('far'); s.summon(); expect(s.tool.state).toBe('held');
  s.toss(); s.setLeft('near'); s.tick();
  expect(s.tool.state).toBe('flying'); s.tool.dispose();
});

it('uses recent swing speed when finger opening arrives after deceleration at 30 Hz', () => {
  const gesture = new ThrowGesture(); const point = new THREE.Vector3(0, 1, 0); let time = 0;
  const sample = (gap: number, dx = 0) => { time += 1 / 30; point.x += dx; return gesture.sample(time, point, gap); };
  sample(0.06); for (let i = 0; i < 8; i++) sample(0.01);
  for (let i = 0; i < 4; i++) sample(0.01, 0.04);
  for (let i = 0; i < 3; i++) sample(0.01);
  expect(sample(0.038).release).toBeNull();
  expect(sample(0.038).release!.x).toBeGreaterThan(0.8);
});

it('rejects a one-frame opening and keeps observer movement out of throw velocity', () => {
  const s = setup(); s.summon(); s.setMiddleGap(0.038); s.tick();
  s.setMiddleGap(0.01); s.tick(); expect(s.tool.state).toBe('held');
  for (let i = 0; i < 12; i++) { s.rig.position.x += 0.04; s.rig.updateMatrixWorld(true); s.tick(); }
  s.setMiddleGap(0.06); s.tick(3); expect(s.tool.state).toBe('held');
  s.summon(); s.toss(); expect(s.tool.state).toBe('flying'); s.tool.dispose();
});

it('uses the outward swing when an earlier upward motion was faster', () => {
  const gesture = new ThrowGesture(), point = new THREE.Vector3(0, 1, 0); let time = 0;
  const sample = (gap: number, dx = 0, dy = 0) => {
    time += 1 / 60; point.x += dx; point.y += dy;
    return gesture.sample(time, point, gap);
  };
  sample(0.06); for (let i = 0; i < 12; i++) sample(0.01);
  for (let i = 0; i < 3; i++) sample(0.01, 0, 0.05);
  for (let i = 0; i < 3; i++) sample(0.01, 0.02);
  sample(0.04); sample(0.04);
  expect(sample(0.04).release!.x).toBeGreaterThan(0.7);
});

it('returns directly to a close fixed approach point while the owner looks around', () => {
  const s = setup(); s.summon(); s.toss();
  for (let i = 0; i < 2000 && s.tool.state !== 'returning'; i++) s.tick();
  expect(s.tool.state).toBe('returning');
  const start = s.position.clone();
  let travelled = 0;
  for (let i = 0; i < 2200 && s.tool.state !== 'handoff'; i++) {
    const previous = s.position.clone();
    s.camera.rotation.y += 0.025; s.rig.updateMatrixWorld(true); s.tick();
    travelled += previous.distanceTo(s.position);
    expect(s.tool.ball.position.distanceTo(s.carry())).toBeLessThan(0.015);
  }
  expect(s.tool.state).toBe('handoff');
  const distance = Math.hypot(s.position.x, s.position.z);
  expect(distance).toBeGreaterThan(0.35); expect(distance).toBeLessThan(0.7);
  expect(travelled).toBeLessThan(start.distanceTo(s.position) + 0.12);
  s.tool.dispose();
});

it('keeps vertical releases and tiny tracking jitters in the hand with red feedback', () => {
  const s = setup(); s.summon();
  for (let i = 0; i < 5; i++) { s.hand.y += 0.04; s.tick(); }
  s.setMiddleGap(0.06); s.tick(3);
  expect(s.tool.state).toBe('held'); expect(s.tool.ball.visible).toBe(true);
  const tip = s.tool.root.getObjectByName('middle-finger-tip') as THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  expect(tip.material.color.getHex()).toBe(0xff546a);
  s.summon();
  for (let i = 0; i < 4; i++) { s.hand.x += i % 2 ? -0.025 : 0.025; s.tick(); }
  s.setMiddleGap(0.06); s.tick(3);
  expect(s.tool.state).toBe('held'); expect(tip.material.color.getHex()).toBe(0xff546a);
  s.tool.dispose();
});

it('shows actual pinch dwell progress and turns ready fingers green', () => {
  const s = setup(); s.tick(2); s.setMiddleGap(0.01); s.tick(5);
  const root = s.tool.root.getObjectByName('Right-hand gesture feedback')!;
  const tip = root.getObjectByName('middle-finger-tip') as THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  const ring = root.children[root.children.indexOf(tip) + 1] as THREE.Mesh;
  expect(root.visible).toBe(true); expect(ring.visible).toBe(true);
  expect(ring.geometry.drawRange.count).toBeGreaterThan(0);
  expect(ring.geometry.drawRange.count).toBeLessThan(48 * 6);
  expect(tip.material.color.getHex()).not.toBe(0x55ffad);
  s.tick(7); expect(s.tool.state).toBe('held'); expect(tip.material.color.getHex()).toBe(0x55ffad);
  s.setMiddleGap(0.06); s.tick(30); s.setShortcut('pinky-finger-tip'); s.tick(15);
  const pinky = root.getObjectByName('pinky-finger-tip') as THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  expect(pinky.material.color.getHex()).not.toBe(0xd7e8f5);
  expect(s.onReset).not.toHaveBeenCalled();
  s.tick(20); expect(s.onReset).toHaveBeenCalledTimes(1);
  expect(pinky.material.color.getHex()).toBe(0x55ffad);
  Object.assign(s.session, { visibilityState: 'hidden' }); s.session.dispatchEvent(new Event('visibilitychange'));
  expect(root.visible).toBe(false);
  s.tool.dispose();
});

it('gives a gentle outward throw a visible arc while rejecting landings at the owner feet', () => {
  const start = new THREE.Vector3(0.25, 1.1, 0);
  const flight = planThrow(start, new THREE.Vector3(0.8, 0.1, 0), new THREE.Vector3(), ground)!;
  expect(flight).not.toBeNull();
  expect(flight.landing.distanceTo(new THREE.Vector3(0, 0.045, 0))).toBeGreaterThan(1);
  expect(flightPoint(flight, flight.duration).distanceTo(flight.landing)).toBeLessThan(1e-6);
  expect(planThrow(start, new THREE.Vector3(0.2, 4, 0), new THREE.Vector3(), ground)).toBeNull();
  expect(planThrow(start, new THREE.Vector3(-0.8, 0.1, 0), new THREE.Vector3(), ground)).toBeNull();
});
