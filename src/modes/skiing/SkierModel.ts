import * as THREE from 'three';
import type { GrabType } from './SkiingController';

export interface SkierPose {
  crouch: number; // 0 stand .. 1 deep tuck
  lean: number; // -1..1 into turn
  grab: GrabType | null;
  airborne: boolean;
  grinding: boolean;
  balance: number;
  crashed: boolean;
  speed: number;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** Point a unit-length (Y-axis) cylinder from a to b. */
function placeLimb(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
  mesh.position.addVectors(a, b).multiplyScalar(0.5);
  const d = _a.subVectors(b, a);
  const len = d.length();
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(_up, d.divideScalar(len || 1));
}

/** Two-bone joint position: bends away from `hint` direction. */
function joint(a: THREE.Vector3, b: THREE.Vector3, l1: number, l2: number, hint: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const d = _b.subVectors(b, a);
  const dist = Math.min(d.length(), l1 + l2 - 1e-3);
  const dir = d.normalize();
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const perp = hint.clone().addScaledVector(dir, -hint.dot(dir)).normalize();
  return out.copy(a).addScaledVector(dir, x).addScaledVector(perp, h);
}

/**
 * Procedural low-poly skier built from primitives, animated with simple
 * two-bone IK so tucks, turns and grabs read clearly. The rig's origin is
 * the centre of mass so flips and spins rotate naturally.
 */
export class SkierModel {
  /** Place at centre of mass, rotate with the controller's orientation. */
  readonly rig = new THREE.Group();
  private body = new THREE.Group();
  private skiL: THREE.Group;
  private skiR: THREE.Group;
  private torso: THREE.Mesh;
  private head: THREE.Group;
  private limbs: Record<string, THREE.Mesh> = {};
  private poleL: THREE.Mesh;
  private poleR: THREE.Mesh;
  private crouch = 0.3;
  private lean = 0;
  private grabBlend = 0;
  private lastGrab: GrabType = 'Mute';
  private materials: THREE.Material[] = [];
  private geometries: THREE.BufferGeometry[] = [];
  static readonly COM = 0.85;

  constructor(jacket = 0xff3d2e, pants = 0x1d2a44) {
    const mat = (color: number, rough = 0.7, metal = 0) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
      this.materials.push(m);
      return m;
    };
    const jacketMat = mat(jacket, 0.6);
    const pantsMat = mat(pants, 0.8);
    const darkMat = mat(0x15171c, 0.5);
    const skinMat = mat(0xe8b796, 0.8);
    const helmetMat = mat(0xf2f2f2, 0.3, 0.1);
    const goggleMat = mat(0xffb020, 0.1, 0.8);
    const skiMat = mat(0x1aa3ff, 0.35, 0.2);
    const poleMat = mat(0xcfd3da, 0.3, 0.8);

    this.rig.add(this.body);
    this.body.position.y = -SkierModel.COM;

    const geo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geometries.push(g);
      return g;
    };
    const unitLimb = (r: number, m: THREE.Material) => {
      const mesh = new THREE.Mesh(geo(new THREE.CylinderGeometry(r, r * 0.9, 1, 8)), m);
      mesh.castShadow = true;
      this.body.add(mesh);
      return mesh;
    };

    const makeSki = (): THREE.Group => {
      const g = new THREE.Group();
      const ski = new THREE.Mesh(geo(new THREE.BoxGeometry(0.1, 0.025, 1.7)), skiMat);
      ski.castShadow = true;
      g.add(ski);
      for (const s of [1, -1]) {
        const tip = new THREE.Mesh(geo(new THREE.BoxGeometry(0.1, 0.025, 0.16)), skiMat);
        tip.position.set(0, 0.03, s * 0.9);
        tip.rotation.x = -s * 0.45;
        g.add(tip);
      }
      const boot = new THREE.Mesh(geo(new THREE.BoxGeometry(0.13, 0.2, 0.3)), darkMat);
      boot.position.set(0, 0.11, 0);
      boot.castShadow = true;
      g.add(boot);
      this.body.add(g);
      return g;
    };
    this.skiL = makeSki();
    this.skiR = makeSki();

    this.torso = new THREE.Mesh(geo(new THREE.CapsuleGeometry(0.17, 0.38, 4, 10)), jacketMat);
    this.torso.castShadow = true;
    this.body.add(this.torso);

    this.head = new THREE.Group();
    const helmet = new THREE.Mesh(geo(new THREE.SphereGeometry(0.13, 14, 10)), helmetMat);
    helmet.scale.set(1, 0.95, 1.1);
    const face = new THREE.Mesh(geo(new THREE.SphereGeometry(0.105, 10, 8)), skinMat);
    face.position.set(0, -0.04, 0.03);
    const goggles = new THREE.Mesh(geo(new THREE.BoxGeometry(0.2, 0.065, 0.06)), goggleMat);
    goggles.position.set(0, 0.0, 0.11);
    this.head.add(helmet, face, goggles);
    helmet.castShadow = true;
    this.body.add(this.head);

    for (const side of ['L', 'R']) {
      this.limbs[`thigh${side}`] = unitLimb(0.075, pantsMat);
      this.limbs[`shin${side}`] = unitLimb(0.065, pantsMat);
      this.limbs[`upper${side}`] = unitLimb(0.055, jacketMat);
      this.limbs[`fore${side}`] = unitLimb(0.05, jacketMat);
      const glove = new THREE.Mesh(geo(new THREE.SphereGeometry(0.055, 8, 6)), darkMat);
      this.limbs[`hand${side}`] = glove;
      this.body.add(glove);
    }
    const poleGeo = geo(new THREE.CylinderGeometry(0.012, 0.012, 1, 6));
    this.poleL = new THREE.Mesh(poleGeo, poleMat);
    this.poleR = new THREE.Mesh(poleGeo, poleMat);
    this.body.add(this.poleL, this.poleR);
  }

  update(dt: number, p: SkierPose): void {
    const k = 1 - Math.exp(-10 * dt);
    const targetCrouch = p.grab ? 0.9 : p.airborne ? 0.45 : p.grinding ? 0.35 : p.crouch;
    this.crouch += (targetCrouch - this.crouch) * k;
    this.lean += (p.lean - this.lean) * k;
    if (p.grab) this.lastGrab = p.grab;
    this.grabBlend += ((p.grab ? 1 : 0) - this.grabBlend) * (1 - Math.exp(-14 * dt));

    const c = this.crouch;
    const g = this.grabBlend;
    const lean = this.lean;
    const stance = 0.13;

    // Skis: in the air the knees pull up during grabs.
    const footLift = g * 0.25;
    const footY = 0.12 + footLift;
    const japan = this.lastGrab === 'Japan' ? g : 0;
    this.skiL.position.set(stance, footLift, 0);
    this.skiR.position.set(-stance, footLift, 0);
    this.skiL.rotation.set(-japan * 0.5, japan * 0.35, 0);
    this.skiR.rotation.set(-japan * 0.5, -japan * 0.35, 0);
    // Edge the skis a little into turns.
    this.skiL.rotation.z = this.skiR.rotation.z = lean * 0.35;

    const hipH = 0.95 - c * 0.38;
    const hip = new THREE.Vector3(lean * 0.18, hipH, -0.06 - c * 0.08);
    const torsoLean = 0.15 + c * 0.55;
    const chestDir = new THREE.Vector3(lean * 0.25, Math.cos(torsoLean), Math.sin(torsoLean)).normalize();
    const chest = hip.clone().addScaledVector(chestDir, 0.5);
    this.torso.position.copy(hip).addScaledVector(chestDir, 0.26);
    this.torso.quaternion.setFromUnitVectors(_up, chestDir);
    this.head.position.copy(chest).addScaledVector(chestDir, 0.17).add(new THREE.Vector3(0, 0.02, 0.04));

    const knee = new THREE.Vector3();
    for (const [side, sx] of [['L', 1], ['R', -1]] as const) {
      const hipJ = hip.clone().add(new THREE.Vector3(sx * 0.1, 0, 0));
      const foot = new THREE.Vector3(sx * stance, footY, 0.02);
      joint(hipJ, foot, 0.45, 0.45, new THREE.Vector3(0, 0, 1), knee);
      placeLimb(this.limbs[`thigh${side}`], hipJ, knee);
      placeLimb(this.limbs[`shin${side}`], knee, foot);

      const shoulder = chest.clone().add(new THREE.Vector3(sx * 0.2, -0.02, 0));
      const hand = this.handTarget(sx, hip, c, p);
      const elbow = joint(shoulder, hand, 0.3, 0.3, new THREE.Vector3(sx * 0.6, -0.5, -0.4), new THREE.Vector3());
      placeLimb(this.limbs[`upper${side}`], shoulder, elbow);
      placeLimb(this.limbs[`fore${side}`], elbow, hand);
      this.limbs[`hand${side}`].position.copy(hand);

      const pole = side === 'L' ? this.poleL : this.poleR;
      // Poles trail behind and out of the way when grabbing.
      const tipDir = new THREE.Vector3(sx * 0.15, -0.65, -0.75).normalize();
      if (p.airborne) tipDir.set(sx * 0.35, -0.3, -0.9).normalize();
      placeLimb(pole, hand, hand.clone().addScaledVector(tipDir, 1.15));
    }
  }

  private handTarget(sx: number, hip: THREE.Vector3, c: number, p: SkierPose): THREE.Vector3 {
    const neutral = new THREE.Vector3(sx * 0.36, hip.y + 0.12 + (1 - c) * 0.05, 0.32 + c * 0.1);
    if (p.grinding) neutral.set(sx * 0.6, hip.y + 0.35 + p.balance * sx * 0.2, 0.15);
    if (p.crashed) neutral.set(sx * 0.6, hip.y + 0.6, 0.1);
    const g = this.grabBlend;
    if (g < 0.01) return neutral;
    const grabSide = this.grabHand(this.lastGrab);
    if ((grabSide === 'L' ? 1 : -1) !== sx) {
      // Free hand out for style.
      return neutral.lerp(new THREE.Vector3(sx * 0.65, hip.y + 0.45, -0.1), g);
    }
    const lift = 0.27;
    const targets: Record<GrabType, THREE.Vector3> = {
      Mute: new THREE.Vector3(-0.13, 0.05 + lift, 0.38),
      Safety: new THREE.Vector3(-0.15, 0.1 + lift, 0.02),
      Japan: new THREE.Vector3(0.12, 0.12 + lift, 0.42),
      Tail: new THREE.Vector3(-0.13, 0.08 + lift, -0.5),
    };
    return neutral.lerp(targets[this.lastGrab], g);
  }

  private grabHand(grab: GrabType): 'L' | 'R' {
    return grab === 'Mute' || grab === 'Japan' ? 'L' : 'R';
  }

  dispose(): void {
    this.materials.forEach((m) => m.dispose());
    this.geometries.forEach((g) => g.dispose());
  }
}
