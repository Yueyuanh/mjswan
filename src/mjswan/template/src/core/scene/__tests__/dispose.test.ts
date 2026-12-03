import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { disposeSceneRoot } from '../dispose';
import { sampleCubeTexture } from '../cubeMap';

it('releases shared scene resources once and leaves other scene objects alive', () => {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  const geometry = new THREE.BoxGeometry();
  const texture = new THREE.Texture();
  const material = new THREE.MeshStandardMaterial({ map: texture, emissiveMap: texture });
  root.add(new THREE.Mesh(geometry, material), new THREE.Mesh(geometry, [material, material]));
  const light = new THREE.DirectionalLight();
  root.add(light);
  const ui = new THREE.Mesh(new THREE.CircleGeometry(), new THREE.MeshBasicMaterial());
  scene.add(root, ui);
  const disposeGeometry = vi.spyOn(geometry, 'dispose');
  const disposeMaterial = vi.spyOn(material, 'dispose');
  const disposeTexture = vi.spyOn(texture, 'dispose');
  const disposeShadow = vi.spyOn(light.shadow, 'dispose');
  const disposeUi = vi.spyOn(ui.geometry, 'dispose');
  disposeSceneRoot(root);
  expect(disposeGeometry).toHaveBeenCalledOnce();
  expect(disposeMaterial).toHaveBeenCalledOnce();
  expect(disposeTexture).toHaveBeenCalledOnce();
  expect(disposeShadow).toHaveBeenCalledOnce();
  expect(disposeUi).not.toHaveBeenCalled();
  expect(scene.children).toEqual([ui]);
});

it('releases a cube texture owned through a material shader hook', () => {
  const root = new THREE.Group();
  const material = new THREE.MeshPhysicalMaterial();
  const cube = new THREE.CubeTexture();
  const dispose = vi.spyOn(cube, 'dispose');
  sampleCubeTexture(material, cube, [1, 1, 1]);
  root.add(new THREE.Mesh(new THREE.BoxGeometry(), material));
  disposeSceneRoot(root);
  expect(dispose).toHaveBeenCalledOnce();
});
