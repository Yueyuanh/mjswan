import * as THREE from 'three';

/** A single-eye scene render never reads the compositor's private framebuffer. */
export class XrViewCapture {
  // three.js applies display encoding and per-material tone mapping only to display targets.
  private readonly target = Object.assign(new THREE.WebGLRenderTarget(1, 1), { isXRRenderTarget: true });
  private readonly camera = new THREE.PerspectiveCamera();
  private readonly canvas = document.createElement('canvas');
  private readonly context = this.canvas.getContext('2d')!;
  private pixels = new Uint8Array(0);
  private image: ImageData | null = null;

  constructor() {
    // Display shaders already encode RGB, so the texture must store those bytes unchanged.
    this.target.texture.internalFormat = 'RGBA8';
  }

  async capture(renderer: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.Camera,
    maxDim: number, quality: number): Promise<Blob> {
    const aspect = eye.projectionMatrix.elements[5] / eye.projectionMatrix.elements[0];
    const width = Math.max(1, Math.round(maxDim * Math.min(1, aspect)));
    const height = Math.max(1, Math.round(maxDim * Math.min(1, 1 / aspect)));
    if (width !== this.canvas.width || height !== this.canvas.height || !this.image) {
      this.canvas.width = width; this.canvas.height = height;
      this.target.setSize(width, height);
      this.pixels = new Uint8Array(width * height * 4);
      this.image = this.context.createImageData(width, height);
    }
    // XR eyes have no parent; world getters would rebuild their matrices without the rig.
    eye.matrixWorld.decompose(this.camera.position, this.camera.quaternion, this.camera.scale);
    this.camera.projectionMatrix.copy(eye.projectionMatrix);
    this.camera.projectionMatrixInverse.copy(eye.projectionMatrixInverse);
    this.camera.layers.mask = eye.layers.mask;
    this.camera.updateMatrixWorld(true);
    const target = renderer.getRenderTarget(), enabled = renderer.xr.enabled;
    const viewport = renderer.getViewport(new THREE.Vector4());
    const scissor = renderer.getScissor(new THREE.Vector4()), scissorTest = renderer.getScissorTest();
    const shadows = renderer.shadowMap.autoUpdate;
    this.target.texture.colorSpace = renderer.outputColorSpace;
    try {
      renderer.xr.enabled = false; renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.target); renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
      renderer.render(scene, this.camera);
      renderer.readRenderTargetPixels(this.target, 0, 0, width, height, this.pixels);
    } finally {
      renderer.setRenderTarget(target); renderer.setViewport(viewport);
      renderer.setScissor(scissor); renderer.setScissorTest(scissorTest);
      renderer.xr.enabled = enabled; renderer.shadowMap.autoUpdate = shadows;
    }
    const row = width * 4;
    for (let y = 0; y < height; y++) {
      this.image.data.set(this.pixels.subarray((height - y - 1) * row, (height - y) * row), y * row);
    }
    this.context.putImageData(this.image, 0, 0);
    return new Promise((resolve, reject) => this.canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error('XR preview encoding failed')), 'image/jpeg', quality,
    ));
  }

  dispose(): void { this.target.dispose(); this.pixels = new Uint8Array(0); this.image = null; }
}
