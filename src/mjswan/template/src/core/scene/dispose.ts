import * as THREE from 'three';

/** Scene-loader resources are shared within one root, never across loaded scenes. */
export function disposeSceneRoot(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.material) for (const material of [mesh.material].flat()) materials.add(material);
    if (object instanceof THREE.Light) (object as THREE.DirectionalLight).shadow?.dispose();
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    material.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) texture.dispose();
  root.removeFromParent();
}
