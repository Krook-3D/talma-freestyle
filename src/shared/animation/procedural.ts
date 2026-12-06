import * as THREE from 'three';

/** Second-order spring: under-damped values give a loose, bouncy feel. */
export class Spring {
  x: number;
  v = 0;
  constructor(public k: number, public zeta: number, x0 = 0) {
    this.x = x0;
  }
  step(target: number, dt: number): number {
    const c = 2 * Math.sqrt(this.k) * this.zeta;
    this.v += (this.k * (target - this.x) - c * this.v) * dt;
    this.x += this.v * dt;
    return this.x;
  }
  snap(x: number): void {
    this.x = x;
    this.v = 0;
  }
}

export class VecSpring {
  readonly x = new THREE.Vector3();
  readonly v = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  constructor(public k: number, public zeta: number) {}
  step(target: THREE.Vector3, dt: number): THREE.Vector3 {
    const c = 2 * Math.sqrt(this.k) * this.zeta;
    this.tmp.subVectors(target, this.x).multiplyScalar(this.k).addScaledVector(this.v, -c);
    this.v.addScaledVector(this.tmp, dt);
    this.x.addScaledVector(this.v, dt);
    return this.x;
  }
  snap(p: THREE.Vector3): void {
    this.x.copy(p);
    this.v.set(0, 0, 0);
  }
}

const _up = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

/** Point a unit-height (Y-axis) cylinder from a to b. */
export function placeLimb(mesh: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  mesh.position.addVectors(a, b).multiplyScalar(0.5);
  const d = _a.subVectors(b, a);
  const len = d.length();
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(_up, d.divideScalar(len || 1));
}

/** Two-bone IK: returns the middle joint, bending toward `hint`. */
export function solveJoint(
  a: THREE.Vector3,
  b: THREE.Vector3,
  l1: number,
  l2: number,
  hint: THREE.Vector3,
  out: THREE.Vector3,
): THREE.Vector3 {
  const d = _b.subVectors(b, a);
  const dist = Math.max(1e-3, Math.min(d.length(), l1 + l2 - 1e-3));
  const dir = d.normalize();
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const perp = hint.clone().addScaledVector(dir, -hint.dot(dir));
  if (perp.lengthSq() < 1e-6) perp.set(0, 0, 1);
  return out.copy(a).addScaledVector(dir, x).addScaledVector(perp.normalize(), h);
}

/** Run `fn` in fixed substeps so springs stay stable at low frame rates. */
export function substep(dt: number, fn: (h: number) => void, max = 1 / 120): void {
  const steps = Math.max(1, Math.ceil(dt / max));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) fn(h);
}
