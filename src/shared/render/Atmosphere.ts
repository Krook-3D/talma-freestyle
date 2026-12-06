import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

/**
 * Sky, sun light with player-following shadows, ambient light, fog and an
 * environment map baked from the sky. Reusable by any outdoor environment.
 */
export class Atmosphere {
  readonly sun: THREE.DirectionalLight;
  readonly sunDirection = new THREE.Vector3();
  private objects: THREE.Object3D[] = [];

  constructor(
    private scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    opts: { elevation: number; azimuth: number; fogColor: number; fogDensity: number },
  ) {
    const sky = new Sky();
    sky.scale.setScalar(10000);
    const u = sky.material.uniforms;
    u['turbidity'].value = 2.5;
    u['rayleigh'].value = 1.2;
    u['mieCoefficient'].value = 0.004;
    u['mieDirectionalG'].value = 0.85;
    const phi = THREE.MathUtils.degToRad(90 - opts.elevation);
    const theta = THREE.MathUtils.degToRad(opts.azimuth);
    this.sunDirection.setFromSphericalCoords(1, phi, theta);
    u['sunPosition'].value.copy(this.sunDirection);

    // Bake the sky into an environment map for image-based lighting.
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.add(sky);
    const env = pmrem.fromScene(envScene, 0, 0.1, 20000).texture;
    envScene.remove(sky);
    pmrem.dispose();
    scene.environment = env;
    scene.environmentIntensity = 0.55;
    this.add(sky);

    scene.fog = new THREE.FogExp2(opts.fogColor, opts.fogDensity);

    const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x8fa3bf, 0.6);
    this.add(hemi);

    this.sun = new THREE.DirectionalLight(0xfff1dd, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const c = this.sun.shadow.camera;
    c.left = -35;
    c.right = 35;
    c.top = 35;
    c.bottom = -35;
    c.near = 1;
    c.far = 300;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.add(this.sun);
    this.add(this.sun.target);
  }

  private add(o: THREE.Object3D): void {
    this.objects.push(o);
    this.scene.add(o);
  }

  /** Keep the shadow frustum centred on the player. */
  follow(focus: THREE.Vector3): void {
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDirection, 150);
  }

  dispose(): void {
    this.objects.forEach((o) => this.scene.remove(o));
    this.scene.fog = null;
    this.scene.environment = null;
  }
}
