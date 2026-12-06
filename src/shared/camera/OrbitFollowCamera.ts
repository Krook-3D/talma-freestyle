import * as THREE from 'three';
import type { MovementController } from '../movement/MovementController';

/**
 * Mouse/keyboard orbit camera that follows any MovementController.
 * Click the canvas to lock the pointer; the mouse then orbits. When the
 * player stops steering the camera, it drifts back behind the movement.
 */
export class OrbitFollowCamera {
  yaw = 0;
  pitch = 0.28;
  distance = 4.6;
  private target = new THREE.Vector3();
  private pos = new THREE.Vector3();
  private idle = 10;
  private initialized = false;
  private onMove = (e: MouseEvent) => {
    if (document.pointerLockElement !== this.dom) return;
    this.yaw -= e.movementX * 0.0025;
    this.pitch = THREE.MathUtils.clamp(this.pitch + e.movementY * 0.002, -0.35, 1.2);
    this.idle = 0;
  };
  private onClick = () => {
    if (document.pointerLockElement !== this.dom) void this.dom.requestPointerLock?.();
  };
  /** Returns the free distance along a ray (for not clipping into walls). */
  raycast: (from: THREE.Vector3, dir: THREE.Vector3, max: number) => number = (_f, _d, m) => m;

  constructor(private camera: THREE.PerspectiveCamera, private dom: HTMLElement) {
    window.addEventListener('mousemove', this.onMove);
    dom.addEventListener('click', this.onClick);
  }

  /** Keyboard look (arrow keys): -1..1 per axis. */
  look(dx: number, dy: number, dt: number): void {
    if (dx || dy) this.idle = 0;
    this.yaw -= dx * 2.4 * dt;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 1.6 * dt, -0.35, 1.2);
  }

  /** Forward direction on the ground plane (for camera-relative input). */
  forward(out: THREE.Vector3): THREE.Vector3 {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).negate();
  }

  snap(target: MovementController, yaw: number): void {
    this.yaw = yaw;
    this.initialized = false;
    this.update(target, 1 / 60);
  }

  update(target: MovementController, dt: number): void {
    this.idle += dt;
    const speed = Math.hypot(target.velocity.x, target.velocity.z);
    if (this.idle > 1.2 && speed > 2) {
      // Ease back behind the direction of travel.
      const want = Math.atan2(target.travelDirection.x, target.travelDirection.z);
      let d = want - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * 1.2);
    }
    const focus = new THREE.Vector3().copy(target.position).add(new THREE.Vector3(0, 1.45, 0));
    this.target.lerp(focus, this.initialized ? 1 - Math.exp(-14 * dt) : 1);
    const dir = new THREE.Vector3(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    );
    const dist = this.distance + Math.min(speed, 10) * 0.08;
    const free = this.raycast(this.target, dir, dist + 0.3) - 0.3;
    const want = this.target.clone().addScaledVector(dir, Math.max(0.6, Math.min(dist, free)));
    this.pos.lerp(want, this.initialized ? 1 - Math.exp(-18 * dt) : 1);
    this.initialized = true;
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.target);
    const fov = 70 + Math.min(1, speed / 9) * 8;
    this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-3 * dt));
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    window.removeEventListener('mousemove', this.onMove);
    this.dom.removeEventListener('click', this.onClick);
    if (document.pointerLockElement === this.dom) document.exitPointerLock();
  }
}
