import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const pluginUrl = process.env.PIKACHU_PLUGINS_PATH
  ? pathToFileURL(process.env.PIKACHU_PLUGINS_PATH).href : new URL('../dist/assets/plugins.js', import.meta.url).href;
const { observations } = await import(pluginUrl);

globalThis.window = { location: { search: '' } };
const frame = (x) => ({
  joint_pos: Array.from({length: 200}, (_, i) => Array(23).fill(x + i)),
  joint_vel: Array.from({length: 200}, () => Array(23).fill(x)),
  anchor_pos: Array.from({length: 200}, (_, i) => [i * 0.01, 0, 0.2]),
  anchor_quat: Array.from({length: 200}, () => [1, 0, 0, 0]),
});
let requested = 1;
const twist = [0.1, 0.2, 0.3];
const ctx = { mjData: {time: 0}, commandManager: {
  getCommand: (name) => name === 'posture' ? [requested] : twist,
  setValue: (name, value) => {
    if (name === 'posture:biped') requested = value;
    else twist[['twist:lin_vel_x', 'twist:lin_vel_y', 'twist:ang_vel_z'].indexOf(name)] = value;
  },
} };
const runner = { getContext: () => ctx };
const gateTwist = new observations.GateTwist(runner, {name: 'GateTwist'});
twist.splice(0, 3, .8, -.7, .6);
assert.deepEqual(Array.from(gateTwist.compute()), [.8, -.7, .6].map(Math.fround));
requested = 0;
assert.deepEqual(Array.from(gateTwist.compute()), [.3, -.3, .3].map(Math.fround));
const pilotTwist = new observations.GateTwist(runner, {name: 'GateTwist', pilot: true});
assert.deepEqual(Array.from(pilotTwist.compute()), [.5, -.5, .5].map(Math.fround));
requested = 1; twist.splice(0, 3, .1, .2, .3);
const gate = new observations.GateReference(runner, {name: 'GateReference', down: frame(0), up: frame(1000)});
const state = {rootPos: new Float32Array([3, 4, .2]), rootQuat: new Float32Array([1, 0, 0, 0])};
let obs = gate.compute(state);
assert.equal(obs.length, 59);
assert.deepEqual(Array.from(obs.slice(0, 4)), [1, 1, 1, 0]);
requested = 0; ctx.mjData.time += .02; obs = gate.compute(state);
assert.ok(Math.abs(obs[1] - .995) < 1e-6);
assert.equal(obs[3], -1); assert.equal(obs[4], 1);
assert.deepEqual(twist, [0, 0, 0]);
assert.ok(Math.abs(obs[50]) < 1e-6);
const cached = gate.compute(state); assert.equal(cached[1], obs[1]);
for (let i = 0; i < 205; i++) {ctx.mjData.time += .02; obs = gate.compute(state);}
assert.equal(obs[1], 0); assert.equal(obs[3], 0);
requested = 1; ctx.mjData.time += .02; obs = gate.compute(state);
assert.equal(obs[3], 1); assert.equal(obs[4], 1001);
assert.ok(Math.abs(obs[50]) < 1e-6);
gate.reset(); requested = 1; ctx.mjData.time = 0; obs = gate.compute(state);
assert.deepEqual(Array.from(obs.slice(0, 4)), [1, 1, 1, 0]);
gate.reset(); requested = 0; ctx.mjData.time = 0;
state.rootQuat = new Float32Array([Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
obs = gate.compute(state);
assert.ok(Math.abs(obs[50]) < 1e-6 && Math.abs(obs[51]) < 1e-6);
for (const [i, value] of [1, 0, 0, 1, 0, 0].entries()) assert.ok(Math.abs(obs[53+i] - value) < 1e-6);
console.log('GateReference: phase, direction, re-anchoring and reset passed');

const hold = new observations.V038StandHold(runner, {name: 'V038StandHold'});
const standing = {rootPos: new Float32Array([3, 4, .225]), rootQuat: new Float32Array([1, 0, 0, 0]),
  rootLinVel: new Float32Array(3), rootAngVel: new Float32Array(3)};
twist.splice(0, 3, 0, 0, 0); ctx.mjData.time = 0;
assert.deepEqual(Array.from(hold.compute(standing)), [0, 0, 0, 0, 0, 0]);
ctx.mjData.time = .2;
let held = hold.compute(standing);
assert.equal(held[4], 1); assert.equal(held[5], 1);
standing.rootPos[0] += .002;
ctx.mjData.time = .22; held = hold.compute(standing);
assert.ok(Math.abs(held[0] - .2) < .0001);
twist[0] = .1; ctx.mjData.time = .24;
assert.deepEqual(Array.from(hold.compute(standing)), [0, 0, 0, 0, 0, 0]);
twist[0] = 0; ctx.mjData.time = .26;
hold.compute(standing); ctx.mjData.time = .74;
assert.equal(hold.compute(standing)[5], 0);
ctx.mjData.time = .76; assert.equal(hold.compute(standing)[5], 1);
hold.reset(); assert.equal(hold.compute(standing)[5], 0);

const pilot = new observations.GateReference(runner, {name: 'GateReference', down: frame(0), up: frame(1000), pilot: true});
requested = 0; ctx.mjData.time = 0;
obs = pilot.compute(standing);
assert.equal(obs.length, 65);
assert.equal(obs[1], 1, 'stationary down requests must also observe the braking window');
ctx.mjData.time = .6; obs = pilot.compute(standing);
assert.ok(Math.abs(obs[1] - (1 - 1 / 199)) < 1e-6);
for (let i = 1; i < 199; i++) {ctx.mjData.time = .6 + i * .02; obs = pilot.compute(standing);}
assert.ok(obs[1] < 1e-6); assert.equal(obs[3], 0);
requested = 1;
for (let i = 0; i < 198; i++) {
  ctx.mjData.time += .02;
  standing.rootPos[0] += .001;
  obs = pilot.compute(standing);
  assert.equal(obs[3], 1);
  assert.deepEqual(Array.from(obs.slice(59)), [0, 0, 0, 0, 0, 0],
    'up transition must reset the stand anchor before each biped teacher inference');
}
for (let i = 0; i < 12; i++) { ctx.mjData.time += .02; obs = pilot.compute(standing); }
assert.equal(obs[3], 0);
assert.equal(obs[64], 1, 'stand capture must become valid after the post-up delay');
console.log('V038: stand capture, release, reset and native-duration gate phase passed');

const brake = new observations.GateReference(runner, {name: 'GateReference', down: frame(0), up: frame(1000), pilot: true});
brake.reset(); requested = 0; ctx.mjData.time = 0;
standing.rootLinVel[0] = 0.5; twist.splice(0, 3, 0.6, 0, 0);
obs = brake.compute(standing);
assert.deepEqual(Array.from(obs.slice(0, 4)), [0, 1, 1, 0], 'braking must keep the full biped actor');
assert.deepEqual(twist, [0, 0, 0]);
twist.splice(0, 3, 0.8, -0.3, 0.4);
assert.deepEqual(Array.from(pilotTwist.compute()), [0, 0, 0], 'slider writes cannot reach the actor during braking');
ctx.mjData.time = 0.8; standing.rootLinVel[0] = 0;
assert.equal(brake.compute(standing)[1], 1);
ctx.mjData.time = 1.12; obs = brake.compute(standing);
assert.ok(Math.abs(obs[1] - (1 - 1 / 199)) < 1e-6);
assert.equal(obs[3], -1);
brake.reset(); requested = 0; ctx.mjData.time = 0; standing.rootLinVel[0] = 0.5;
brake.compute(standing); ctx.mjData.time = 5; obs = brake.compute(standing);
assert.equal(requested, 1, 'timeout must cancel rather than force the transition');
assert.equal(obs[1], 1); assert.equal(obs[3], 0);
assert.deepEqual(Array.from(pilotTwist.compute()), [0, 0, 0]);
console.log('V038: measured braking, actor selection, input lock and timeout cancellation passed');
