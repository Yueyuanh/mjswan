import * as THREE from 'three';
import type { PlaneRecentre } from './plane';

type Entry = { mesh: THREE.Mesh; original: THREE.MeshStandardMaterial; projected: THREE.MeshStandardMaterial };

/** The native skybox viewer's world-anchored panorama projection, sharing the sky texture. */
export class PhotoGround {
  private readonly entries: Entry[] = [];
  private texture: THREE.Texture | null = null;
  private hidden = false;

  bind(root: THREE.Object3D): void {
    this.clear();
    root.updateWorldMatrix(true, true);
    root.traverse((mesh) => {
      if (!(mesh instanceof THREE.Mesh) || !mesh.userData.isGroundPlane ||
        !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
      const original = mesh.material;
      const projected = original.clone();
      const anchor = mesh.userData.recentre as PlaneRecentre | undefined;
      const origin = anchor && mesh.parent
        ? mesh.parent.localToWorld(anchor.origin.clone()) : mesh.getWorldPosition(new THREE.Vector3());
      origin.add(new THREE.Vector3(0, 1.6, 0));
      projected.toneMapped = false;
      projected.userData.photoGround = true;
      projected.onBeforeCompile = (shader) => {
        shader.uniforms.photoOrigin = { value: origin };
        shader.vertexShader = 'varying vec3 photoWorld;\n' + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>',
          '#include <project_vertex>\nphotoWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        shader.fragmentShader = 'varying vec3 photoWorld;\nuniform vec3 photoOrigin;\n' + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',
          '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>');
        shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
          vec3 photoDirection = normalize(photoWorld - photoOrigin);
          vec2 photoUv = vec2(atan(photoDirection.z, photoDirection.x) / (2.0 * PI) + 0.5,
            asin(clamp(photoDirection.y, -1.0, 1.0)) / PI + 0.5);
          vec2 photoDx = dFdx(photoUv), photoDy = dFdy(photoUv);
          photoDx.x -= floor(photoDx.x + 0.5);
          photoDy.x -= floor(photoDy.x + 0.5);
          vec3 photoColor = textureGrad(map, photoUv, photoDx, photoDy).rgb;
        `);
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
          'outgoingLight = photoColor * mix(0.35, 1.0, getShadowMask());\n#include <opaque_fragment>');
      };
      projected.customProgramCacheKey = () => 'mjswan-photo-ground-v1';
      this.entries.push({ mesh, original, projected });
    });
    this.apply();
  }

  set(texture: THREE.Texture | null, hidden: boolean): void {
    this.texture = texture; this.hidden = hidden; this.apply();
  }

  restore(): void { for (const entry of this.entries) entry.mesh.material = entry.original; }
  apply(): void {
    for (const { mesh, original, projected } of this.entries) {
      if (this.texture && !this.hidden) {
        if (projected.map !== this.texture) { projected.map = this.texture; projected.needsUpdate = true; }
        mesh.material = projected;
      } else { mesh.material = original; }
    }
  }

  asModel<T>(draw: () => T): T {
    this.restore();
    try { return draw(); }
    finally { this.apply(); }
  }

  clear(): void {
    this.restore();
    for (const { projected } of this.entries) projected.dispose();
    this.entries.length = 0;
  }
}
