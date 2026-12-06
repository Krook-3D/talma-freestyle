import * as THREE from 'three';

/** Renderer, scene, camera and a fixed-timestep main loop. */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.1, 6000);
  private clock = new THREE.Timer();
  private accumulator = 0;
  static readonly FIXED_DT = 1 / 120;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    container.appendChild(this.renderer.domElement);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  start(fixedUpdate: (dt: number) => void, update: (dt: number) => void): void {
    this.renderer.setAnimationLoop((time) => {
      this.clock.update(time);
      const dt = Math.min(this.clock.getDelta(), 1 / 20);
      this.accumulator += dt;
      while (this.accumulator >= Engine.FIXED_DT) {
        fixedUpdate(Engine.FIXED_DT);
        this.accumulator -= Engine.FIXED_DT;
      }
      update(dt);
      this.renderer.render(this.scene, this.camera);
    });
  }
}
