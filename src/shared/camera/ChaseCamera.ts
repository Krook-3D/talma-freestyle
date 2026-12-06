import * as THREE from 'three';
import type { MovementController } from '../movement/MovementController';

export interface ChaseCameraOptions {
  distance: number;
  height: number;
  lookAhead: number;
  baseFov: number;
  maxFov: number;
  /** Speed (m/s) at which the FOV reaches maxFov. */
  fovSpeed: number;
}

/**
 * Third-person chase camera that follows any MovementController.
 * Follows the travel direction (not the body), so spins and flips stay
 * readable, and widens the FOV with speed for a sense of velocity.
 */
export class ChaseCamera {
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private dir = new THREE.Vector3(0, 0, 1);
  private shake = 0;
  private tmp = new THREE.Vector3();
  private initialized = false;
  private air = 0;
  groundHeight: (x: number, z: number) => number = () => -Infinity;
  frozen = false;

  constructor(
    private camera: THREE.PerspectiveCamera,
    private opts: ChaseCameraOptions = { distance: 6.5, height: 2.4, lookAhead: 4, baseFov: 68, maxFov: 88, fovSpeed: 32 },
  ) {}

  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount);
  }

  snap(target: MovementController): void {
    this.initialized = false;
    this.update(target, 1);
  }

  update(target: MovementController, dt: number): void {
    const o = this.opts;
    const speed = target.velocity.length();
    if (!this.frozen) {
      const k = 1 - Math.exp(-(target.grounded ? 4 : 1.6) * dt);
      this.dir.lerp(target.travelDirection, this.initialized ? k : 1).setY(0).normalize();
    }
    // Pull back and up while airborne so the landing stays in view.
    this.air = target.grounded ? Math.max(0, this.air - dt * 2) : Math.min(1.5, this.air + dt);
    const dist = o.distance + Math.min(speed, 30) * 0.05 + this.air * 1.4;
    const desired = this.tmp
      .copy(target.position)
      .addScaledVector(this.dir, -dist)
      .add(new THREE.Vector3(0, o.height + this.air * 1.1, 0));
    const floor = this.groundHeight(desired.x, desired.z) + 1.2;
    if (desired.y < floor) desired.y = floor;

    const follow = this.initialized ? 1 - Math.exp(-8 * dt) : 1;
    this.pos.lerp(desired, follow);
    // Never fall far behind at high speed.
    const maxLag = dist * 1.6;
    if (this.pos.distanceTo(target.position) > maxLag) {
      this.pos.sub(target.position).setLength(maxLag).add(target.position);
    }
    const lookTarget = new THREE.Vector3()
      .copy(target.position)
      .addScaledVector(this.dir, o.lookAhead + Math.min(speed, 25) * 0.12)
      .add(new THREE.Vector3(0, 1.0 - this.air * 0.5, 0));
    this.look.lerp(lookTarget, this.initialized ? 1 - Math.exp(-10 * dt) : 1);
    this.initialized = true;

    this.camera.position.copy(this.pos);
    if (this.shake > 0) {
      const s = this.shake * 0.12;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    this.camera.lookAt(this.look);

    const t = Math.min(1, speed / o.fovSpeed);
    const fov = o.baseFov + (o.maxFov - o.baseFov) * t * t;
    this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-3 * dt));
    this.camera.updateProjectionMatrix();
  }
}
