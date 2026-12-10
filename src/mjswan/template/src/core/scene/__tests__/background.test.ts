import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { SceneBackground } from '../background';

afterEach(() => vi.restoreAllMocks());

it('disposes replaced panoramas and uses a black background without changing lighting', async () => {
  const scene = new THREE.Scene();
  const light = new THREE.HemisphereLight(); scene.add(light);
  const first = new THREE.Texture<HTMLImageElement>();
  const second = new THREE.Texture<HTMLImageElement>();
  const dispose = vi.spyOn(first, 'dispose');
  const disposeSecond = vi.spyOn(second, 'dispose');
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const background = new SceneBackground(scene);
  await background.set(new ArrayBuffer(1));
  expect(scene.background).toBe(first);
  expect(first.mapping).toBe(THREE.EquirectangularReflectionMapping);
  expect(first.colorSpace).toBe(THREE.SRGBColorSpace);
  await background.set(new ArrayBuffer(1));
  expect(dispose).toHaveBeenCalledOnce();
  await background.set(null);
  expect(disposeSecond).toHaveBeenCalledOnce();
  expect((scene.background as THREE.Color).getHex()).toBe(0);
  expect(scene.children).toEqual([light]);
  expect(scene.environment).toBe(null);
});

it('preserves the selected panorama over scene rebuilds and hides it for passthrough', async () => {
  const scene = new THREE.Scene();
  const panorama = new THREE.Texture<HTMLImageElement>();
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockResolvedValue(panorama);
  const background = new SceneBackground(scene);
  scene.background = new THREE.CubeTexture(); background.captureModel();
  await background.set(new ArrayBuffer(1));
  background.setHidden(true);
  expect(scene.background).toBe(null);
  background.clearModel();
  scene.background = new THREE.CubeTexture(); background.captureModel();
  background.beforeGraphics(); background.afterGraphics();
  expect(scene.background).toBe(null);
  background.setHidden(false);
  expect(scene.background).toBe(panorama);
});

it('keeps the latest selection when an old image decode finishes late', async () => {
  const scene = new THREE.Scene();
  const background = new SceneBackground(scene);
  const stale = new THREE.Texture<HTMLImageElement>();
  const dispose = vi.spyOn(stale, 'dispose');
  let finish!: (texture: THREE.Texture<HTMLImageElement>) => void;
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const pending = background.set(new ArrayBuffer(1));
  await Promise.resolve();
  await background.set(null);
  finish(stale); await pending;
  expect(dispose).toHaveBeenCalledOnce();
  expect((scene.background as THREE.Color).getHex()).toBe(0);
});

it('ignores a pending fetch after the engine is disposed', async () => {
  const scene = new THREE.Scene();
  const background = new SceneBackground(scene);
  let finish!: (bytes: ArrayBuffer) => void;
  const loader = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync');
  const pending = background.set(() => new Promise((resolve) => { finish = resolve; }));
  background.dispose(); finish(new ArrayBuffer(1)); await pending;
  expect(loader).not.toHaveBeenCalled();
  expect(scene.background).toBe(null);
});
