import * as THREE from 'three';
import { resolveBytes, type Bytes } from '../utils/bytes';
import { PhotoGround } from './photoGround';

/** An instance-owned background override that survives model rebuilds and AR hiding. */
export class SceneBackground {
  private model: THREE.Scene['background'] = null;
  private override: THREE.Texture | THREE.Color | null = null;
  private version = 0;
  private hidden = false;
  private readonly ground = new PhotoGround();
  private root: THREE.Object3D | null = null;

  constructor(private readonly scene: THREE.Scene) {}

  captureModel(): void {
    this.model = this.scene.background;
    const root = this.scene.getObjectByName('MuJoCo Root') ?? this.scene;
    if (this.root !== root) { this.ground.bind(root); this.root = root; }
  }
  beforeGraphics(): void { this.scene.background = this.model; this.ground.restore(); }
  afterGraphics(): void { this.captureModel(); this.apply(); }
  clearModel(): void { this.ground.clear(); this.root = null; this.model = null; }
  setHidden(hidden: boolean): void { this.hidden = hidden; this.apply(); }

  async set(image: Bytes | null): Promise<void> {
    const version = ++this.version;
    let next: THREE.Texture | THREE.Color = new THREE.Color(0);
    if (image !== null) {
      const bytes = await resolveBytes(image);
      if (version !== this.version) return;
      const url = URL.createObjectURL(new Blob([bytes]));
      try { next = await new THREE.TextureLoader().loadAsync(url); }
      finally { URL.revokeObjectURL(url); }
      next.mapping = THREE.EquirectangularReflectionMapping;
      next.colorSpace = THREE.SRGBColorSpace;
    }
    if (version !== this.version) { if (next instanceof THREE.Texture) next.dispose(); return; }
    if (this.override instanceof THREE.Texture) this.override.dispose();
    this.override = next;
    this.apply();
  }

  private apply(): void {
    this.scene.background = this.hidden ? null : this.override ?? this.model;
    this.ground.set(this.override instanceof THREE.Texture ? this.override : null, this.hidden);
  }

  asModel<T>(draw: () => T): T { return this.ground.asModel(draw); }

  dispose(): void {
    this.version++;
    this.ground.clear(); this.root = null;
    if (this.override instanceof THREE.Texture) this.override.dispose();
    this.override = this.model = this.scene.background = null;
  }
}
