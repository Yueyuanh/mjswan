import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { SceneBackground } from '../background';
import { PhotoGround } from '../photoGround';

function floor() {
  const root = new THREE.Group(); root.name = 'MuJoCo Root';
  const original = new THREE.MeshStandardMaterial({ color: 0x336688, map: new THREE.Texture() });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), original);
  mesh.userData.isGroundPlane = true;
  root.add(mesh);
  return { root, mesh, original };
}

it('shares the panorama with the floor and restores the original material for black and AR', async () => {
  const { root, mesh, original } = floor();
  const scene = new THREE.Scene(); scene.add(root);
  const sky = new THREE.Texture<HTMLImageElement>();
  const loader = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockResolvedValue(sky);
  const background = new SceneBackground(scene); background.captureModel();
  try {
    await background.set(new ArrayBuffer(1));
    const photo = mesh.material;
    expect(photo).not.toBe(original); expect(photo.map).toBe(sky);
    expect(photo.userData.photoGround).toBe(true);
    background.beforeGraphics(); expect(mesh.material).toBe(original);
    background.afterGraphics(); expect(mesh.material).toBe(photo);
    background.setHidden(true); expect(mesh.material).toBe(original);
    background.setHidden(false); expect(mesh.material).toBe(photo);
    background.asModel(() => { expect(mesh.material).toBe(original); });
    expect(mesh.material).toBe(photo);
    await background.set(null); expect(mesh.material).toBe(original);
  } finally { background.dispose(); loader.mockRestore(); }
});

it('releases only its projected materials on scene changes, retaining the shared sky', () => {
  const { root, mesh, original } = floor();
  const photo = new PhotoGround(); photo.bind(root);
  const sky = new THREE.Texture(); const skyDispose = vi.spyOn(sky, 'dispose');
  const originalDispose = vi.spyOn(original, 'dispose');
  photo.set(sky, false);
  const projectedDispose = vi.spyOn(mesh.material, 'dispose');
  expect(() => photo.asModel(() => { throw new Error('sensor failure'); })).toThrow('sensor failure');
  expect(mesh.material.userData.photoGround).toBe(true);
  photo.clear();
  expect(mesh.material).toBe(original);
  expect(projectedDispose).toHaveBeenCalledOnce();
  expect(skyDispose).not.toHaveBeenCalled(); expect(originalDispose).not.toHaveBeenCalled();
});
