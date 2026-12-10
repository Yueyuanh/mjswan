import { createEngine, type ScenePose } from '../engine';
import { parseManifest } from '../manifest';
import { signalReady } from '../core/utils/readySignal';
import type { PosePacket } from './xrSync';

/** Local observer: model assets load once, then only poses arrive over WebSocket. */
export async function startXrSyncViewer(root: HTMLElement): Promise<() => void> {
  root.innerHTML = `<div style="position:fixed;inset:0;background:#0a111b;color:#e7eff9;font:14px system-ui">
    <header style="height:58px;display:flex;align-items:center;gap:18px;padding:0 22px;border-bottom:1px solid #26354a">
      <strong>Pikachu XR 动作同步 · 8447</strong><button id="sync-view">切换自由观察</button>
      <span id="sync-status">正在加载场景资源…</span></header>
    <main id="sync-stage" style="position:absolute;inset:58px 0 32px;display:grid;place-items:center;overflow:hidden">
      <div id="sync-canvas" style="width:100%;height:100%"></div></main>
    <footer style="position:absolute;bottom:0;height:32px;padding:6px 22px;color:#a7b9cc">仅同步虚拟场景；自由观察时可用鼠标旋转、缩放。头显保持 8443 或 8445 页面。</footer></div>`;
  const container = root.querySelector<HTMLDivElement>('#sync-canvas')!;
  const stage = root.querySelector<HTMLElement>('#sync-stage')!;
  const status = root.querySelector<HTMLElement>('#sync-status')!;
  const button = root.querySelector<HTMLButtonElement>('#sync-view')!;
  const bytes = (path: string) => async () => {
    const response = await fetch(`/${path}`);
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.arrayBuffer();
  };
  const manifest = await (await fetch('/manifest.json')).text();
  const catalog = parseManifest(manifest, bytes);
  const skies = await (await fetch('/skybox/index.json')).json() as { id: string; path: string | null }[];
  const engine = await createEngine(container);
  (window as Window & { __pikachuXrObserver?: { engine: typeof engine } }).__pikachuXrObserver = { engine };
  let disposed = false, follow = true, busy = false, retry = 0, lastFrame = 0, frames = 0;
  let latest: PosePacket | null = null, applied: PosePacket | null = null;
  let modelKey = '', skinKey = '', skyKey = '', sampleTime = performance.now();
  let xrayValue: boolean | null = null, failure = '';
  let socket: WebSocket | null = null;

  const fit = (pose?: ScenePose) => {
    const aspect = follow && pose ? pose.view.projection[5] / pose.view.projection[0] : stage.clientWidth / stage.clientHeight;
    const width = Math.min(stage.clientWidth, stage.clientHeight * aspect);
    container.style.width = `${width}px`; container.style.height = `${width / aspect}px`;
  };
  const loadFetchTool = () => engine.xr.setFetchTool({
    model: bytes('pokeball/pokeball.obj'), texture: bytes('pokeball/pokeball_albedo.png'),
    rootBody: 'robot/base_link', carryBody: 'robot/head_yaw_link',
    pitchJoint: 'robot/head_pitch_joint', yawJoint: 'robot/head_yaw_joint',
    bodyFrame: () => [0, 0, 0, 1], canRun: () => false,
    onDrive: () => {}, onReset: () => {}, onRecenter: () => {},
  });
  await loadFetchTool();

  const apply = async () => {
    if (busy || disposed) return;
    busy = true;
    try {
      while (latest && !disposed) {
        const packet = latest; latest = null;
        const { content, state } = packet;
        const project = catalog.projects.find((entry) => entry.id === content.project);
        const scene = project?.scenes.find((entry) => entry.id === content.scene);
        if (!scene) throw new Error('头显场景与本地资源不匹配');
        const nextModel = `${content.project}/${content.scene}`;
        if (modelKey !== nextModel) {
          status.textContent = `正在加载 ${project!.name} / ${scene.name}…`;
          const input = await scene.buildScene({ policy: null, skin: null, splat: null });
          input.policy = null; input.startPaused = true;
          await engine.loadScene(input);
          engine.camera.setTracking(false); engine.debugVis.setEnabled(false);
          modelKey = nextModel; skinKey = ''; skyKey = ''; xrayValue = null;
        }
        const nextSkin = JSON.stringify([content.skin, content.beside]);
        if (nextSkin !== skinKey) {
          const entry = scene.skins.find((entry) => entry.id === content.skin);
          const input = entry ? await entry.build() : null;
          if (input && content.beside) {
            const offset = input.config.offset ?? [0, 0, 0];
            input.config = { ...input.config, hide_robot: false, hide_tendons: false,
              offset: [offset[0], offset[1] + 0.7, offset[2]] };
          }
          await engine.setSkin(input); skinKey = nextSkin; xrayValue = null;
        }
        if (skyKey !== content.skybox) {
          const sky = skies.find((entry) => entry.id === content.skybox);
          await engine.graphics.setBackground(sky?.path ? bytes(`skybox/${sky.path}`) : null);
          skyKey = content.skybox;
        }
        if (disposed) break;
        if (xrayValue !== content.xray) {
          engine.debugVis.setEnabled(content.xray);
          engine.debugVis.set('xray', content.xray); xrayValue = content.xray;
        }
        engine.applyScenePose(state, follow);
        fit(state); applied = packet; frames++; failure = '';
      }
    } catch (error) {
      const message = `同步失败：${String(error)}`;
      if (failure !== message) console.error('[Pikachu pose observer]', error);
      failure = message; status.textContent = failure;
    } finally { busy = false; }
  };
  button.onclick = () => {
    follow = !follow; button.textContent = follow ? '切换自由观察' : '切换跟随头显';
    if (applied) { engine.applyScenePose(applied.state, follow); fit(applied.state); }
  };
  const resize = () => fit(applied?.state);
  window.addEventListener('resize', resize);
  const connect = () => {
    if (disposed) return;
    const url = new URL('/watch', location.href); url.protocol = 'wss:';
    socket = new WebSocket(url);
    socket.onopen = () => { status.textContent = '已连接，等待头显动作'; };
    socket.onmessage = (event) => {
      try {
        const packet = JSON.parse(String(event.data)) as PosePacket;
        if (packet.type !== 'pose') return;
        latest = packet; lastFrame = performance.now(); void apply();
      } catch (error) { status.textContent = `数据错误：${String(error)}`; }
    };
    socket.onclose = () => {
      status.textContent = '同步连接断开，正在重连…';
      if (!disposed) retry = window.setTimeout(connect, 2000);
    };
    socket.onerror = () => socket?.close();
  };
  const timer = window.setInterval(() => {
    const now = performance.now();
    if (failure) status.textContent = failure;
    else if (applied && !busy) {
      const source = applied.state.immersive ? 'XR 左眼' : '桌面视角';
      const rate = frames * 1000 / (now - sampleTime);
      status.textContent = now - lastFrame > 2500 ? `${source} · 等待头显恢复，保留最后姿态`
        : `${follow ? source : '自由观察'} · ${rate.toFixed(1)} 次/秒 · ${applied.state.fetch?.phase ?? 'idle'}`;
    }
    frames = 0; sampleTime = now;
  }, 1000);
  connect(); signalReady();
  return () => {
    disposed = true; socket?.close(); window.clearInterval(timer); window.clearTimeout(retry);
    window.removeEventListener('resize', resize); engine.dispose();
  };
}
