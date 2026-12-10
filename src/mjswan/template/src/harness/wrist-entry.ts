import * as THREE from 'three';
import { WristPanel } from '../core/xr/wristPanel';
import { XR_TELEOP_PAGES } from '../teleop/xrPages';
import { XR_GUIDE } from '../teleop/xrGuide';
import './wrist.css';

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <header class="lab-header">
    <div><h1>精灵球控制台 · 本地实验室</h1><p>菜单放在左手手背，用鼠标模拟触碰或捏合。</p></div>
    <span class="lab-tag">LOCAL PREVIEW</span>
  </header>
  <main class="lab-layout">
    <section class="lab-stage" aria-label="三维手部模拟">
      <div class="lab-caption">左手手背 · 与 VR 共用同一套菜单代码</div>
      <div class="lab-status" role="status">中央精灵球折叠或展开，按住方向按钮移动。</div>
    </section>
    <aside class="lab-controls">
      <h2>模拟环境</h2>
      <label>右手操作方式<select id="input-mode"><option value="pinch">看向按钮 + 捏合（鼠标按住）</option><option value="touch">食指触碰（鼠标按住）</option></select></label>
      <label>模拟手腕距离 <output id="distance-label">70 cm</output><input id="distance" aria-label="手腕距离" type="range" min="45" max="95" value="70" /></label>
      <label><input id="jitter" type="checkbox" />模拟手腕抖动（菜单平滑跟随）</label>
      <label><input id="guide" type="checkbox" />显示中文新手教程</label>
      <button id="lose-left">左手短暂丢失追踪</button>
      <button id="lose-right">右手短暂丢失追踪</button>
      <button id="flip-left">翻转左手</button>
      <button id="restart">重新进入模拟</button>
      <small>面板平滑跟随左手手背；触碰或捏合时暂时固定。翻到掌心时隐藏。Actions 中的 Hold Exit 要持续按住 1 秒，轻点不会退出。</small>
      <small>距离改变会产生正常的近大远小。这里验证面板布局和输入逻辑，不模拟 visionOS 系统手势、真实眼动或机器人碰撞。</small>
      <div class="lab-log" aria-label="操作记录">等待操作…</div>
    </aside>
  </main>`;

const stage = document.querySelector<HTMLElement>('.lab-stage')!;
const status = document.querySelector<HTMLElement>('.lab-status')!;
const log = document.querySelector<HTMLElement>('.lab-log')!;
const mode = document.querySelector<HTMLSelectElement>('#input-mode')!;
const distance = document.querySelector<HTMLInputElement>('#distance')!;
const jitter = document.querySelector<HTMLInputElement>('#jitter')!;
const guide = document.querySelector<HTMLInputElement>('#guide')!;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#152235');
scene.fog = new THREE.Fog('#152235', 2, 8);
const camera = new THREE.PerspectiveCamera(80, 1, 0.01, 20);
camera.position.set(0, 1.6, 0.8);
camera.lookAt(0, 1.42, 0);
camera.updateMatrixWorld();
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
stage.prepend(renderer.domElement);
scene.add(new THREE.HemisphereLight(0xd8efff, 0x33415b, 3));
scene.add(new THREE.GridHelper(10, 40, 0x46627e, 0x263b52));
const rig = new THREE.Group();
scene.add(rig);
const hands = [0, 1].map(() => Object.assign(new THREE.Group(), { joints: {} }) as THREE.XRHandSpace);
const [left, right] = hands;
rig.add(...hands);
rig.add(camera);
const wrist = Object.assign(new THREE.Group(), { jointRadius: 0.01 });
left.joints.wrist = wrist;
left.add(wrist);
for (const [name, x] of [['index', 0.026], ['pinky', -0.026]] as const) {
  const knuckle = Object.assign(new THREE.Group(), { jointRadius: 0.009 });
  knuckle.position.set(x, 0.075, 0);
  wrist.add(knuckle);
  left.joints[`${name}-finger-phalanx-proximal`] = knuckle;
}
const tip = Object.assign(new THREE.Group(), { jointRadius: 0.008 });
right.joints['index-finger-tip'] = tip;
right.add(tip);
const pointer = new THREE.Mesh(new THREE.SphereGeometry(0.008), new THREE.MeshBasicMaterial({ color: '#c6efff', depthTest: false }));
pointer.renderOrder = 1001;
tip.add(pointer);
// A stylized hand is a pose marker, not a replacement for tracked hand geometry.
const handMarker = new THREE.Group();
const handMaterial = new THREE.MeshStandardMaterial({ color: '#7b9cb4', transparent: true, opacity: 0.55, roughness: 0.6 });
const palm = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.08, 0.02), handMaterial);
palm.position.set(0, -0.015, -0.035);
handMarker.add(palm);
for (let finger = 0; finger < 5; finger++) {
  const node = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, finger === 0 ? 0.035 : 0.06), handMaterial);
  node.position.set((finger - 2) * 0.018, finger === 0 ? 0.005 : 0.067, -0.035);
  if (finger === 0) node.rotation.z = -0.65;
  handMarker.add(node);
}
wrist.add(handMarker);

const reference = {} as XRReferenceSpace;
const source = { handedness: 'right', targetRaySpace: {}, targetRayMode: 'transient-pointer' } as XRInputSource;
const session = Object.assign(new EventTarget(), { visibilityState: 'visible', inputSources: [] }) as unknown as XRSession;
const panel = new WristPanel(scene, rig, camera, hands, () => reference);
left.dispatchEvent({ type: 'connected', data: { handedness: 'left' } as XRInputSource });
right.dispatchEvent({ type: 'connected', data: { handedness: 'right' } as XRInputSource });
const calls: Array<[string, boolean]> = [];
let exited = false;
let down = false;
let inside = false;
let leftLostUntil = 0;
let rightLostUntil = 0;
const cursor = new THREE.Vector2();
const raycaster = new THREE.Raycaster();
const plane = new THREE.Plane();
const point = new THREE.Vector3();
const normal = new THREE.Vector3();
const rayPose = new THREE.Object3D();
const frame = { getPose: () => performance.now() < rightLostUntil ? null : ({ transform: { matrix: rayPose.matrix.elements } }) } as unknown as XRFrame;
const dispatch = (type: string) => session.dispatchEvent(Object.assign(new Event(type), { inputSource: source, frame }));
function start(): void {
  down = exited = false;
  leftLostUntil = rightLostUntil = 0;
  wrist.rotation.set(0, 0, 0);
  camera.fov = guide.checked ? 95 : 80;
  camera.lookAt(0, guide.checked ? 1.58 : 1.42, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  panel.configure({ pages: XR_TELEOP_PAGES, openOnEntry: true, guide: guide.checked ? XR_GUIDE : [],
    onAction: (id, pressed) => {
      calls.push([id, pressed]);
      log.textContent = calls.slice(-8).map(([name, active]) => `${active ? 'PRESS  ' : 'RELEASE'} ${name}`).join('\n');
      status.textContent = pressed ? `操作：${id}${id === 'exit' ? '，已模拟退出，可点击“重新进入模拟”' : '，松开停止'}` : '已松开，移动已停止。';
      if (id === 'exit' && pressed) { exited = true; panel.attach(null); }
    } });
  panel.attach(session);
}

function posePointer(): void {
  raycaster.setFromCamera(cursor, camera);
  rayPose.position.copy(raycaster.ray.origin);
  rayPose.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), raycaster.ray.direction);
  rayPose.updateMatrix();
  normal.set(0, 0, 1).applyQuaternion(panel.root.quaternion);
  plane.setFromNormalAndCoplanarPoint(normal, panel.root.position);
  if (inside && !exited && raycaster.ray.intersectPlane(plane, point)) {
    tip.position.copy(point).addScaledVector(normal, mode.value === 'touch' && down ? 0 : 0.07);
    pointer.visible = true;
  } else { tip.position.set(2, 2, 2); pointer.visible = false; }
  right.updateMatrixWorld(true);
}

const resize = new ResizeObserver(() => {
  renderer.setSize(stage.clientWidth, stage.clientHeight);
  camera.aspect = stage.clientWidth / stage.clientHeight;
  camera.updateProjectionMatrix();
});
resize.observe(stage);
renderer.domElement.addEventListener('pointermove', (event) => {
  const rect = renderer.domElement.getBoundingClientRect();
  cursor.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
  inside = true;
});
renderer.domElement.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || exited) return;
  renderer.domElement.setPointerCapture(event.pointerId);
  posePointer();
  panel.update(); // A direct touch must approach from in front of the surface.
  down = true;
  if (mode.value === 'pinch') dispatch('selectstart');
});
const release = () => { if (down) dispatch('selectend'); down = false; };
renderer.domElement.addEventListener('pointerup', release);
renderer.domElement.addEventListener('pointercancel', release);
renderer.domElement.addEventListener('pointerleave', () => { inside = false; release(); });
window.addEventListener('blur', release);
mode.addEventListener('change', release);
distance.addEventListener('input', () => { document.querySelector('#distance-label')!.textContent = `${distance.value} cm`; });
guide.addEventListener('change', start);
document.querySelector('#lose-left')!.addEventListener('click', () => { leftLostUntil = performance.now() + 500; });
document.querySelector('#lose-right')!.addEventListener('click', () => { rightLostUntil = performance.now() + 500; });
document.querySelector('#flip-left')!.addEventListener('click', () => { wrist.rotation.y = wrist.rotation.y ? 0 : Math.PI; });
document.querySelector('#restart')!.addEventListener('click', start);
start();
renderer.setAnimationLoop((now) => {
  left.visible = wrist.visible = now >= leftLostUntil;
  right.visible = tip.visible = now >= rightLostUntil;
  const noise = jitter.checked ? Math.sin(now * 0.11) * 0.008 : 0;
  wrist.position.set(-0.26 + noise, 1.37 + noise * 0.6, camera.position.z - Number(distance.value) / 100 + noise);
  rig.updateMatrixWorld(true);
  posePointer();
  panel.update(down && mode.value === 'pinch' ? frame : undefined, now);
  renderer.render(scene, camera);
});

// The E2E suite injects poses into the same panel rendered by this preview.
Object.assign(window, { __wristLab: { panel, calls, left, right, wrist, tip, camera, renderer, scene, source, session, frame, dispatch, start } });
