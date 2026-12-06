import * as THREE from 'three';
import type { GrabType } from './SkiingController';

/** What the animation layer needs to know about the rider each frame. */
export interface SkierPose {
  crouch: number; // 0 tall .. 1 deep tuck
  lean: number; // -1..1 into the turn
  steer: number;
  grab: GrabType | null;
  airborne: boolean;
  grinding: boolean;
  crashed: boolean;
  balance: number;
  speed: number;
  spinVel: number; // rad/s around the vertical axis
  flipVel: number; // rad/s, + = back
  spinIntent: number; // spin input held on the ground (pre-wind)
  switchRiding: boolean;
  brake: boolean;
}

/** Second-order spring: under-damped values give the loose, bouncy feel. */
class Spring {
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
}

class VecSpring {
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

interface SkiPose {
  lift: number;
  z: number;
  pitch: number; // + nose up
  yaw: number; // + nose turns toward the rider's left
  roll: number;
}

interface GrabHand {
  hand: 1 | -1; // +1 left hand, -1 right hand
  ski: 1 | -1; // +1 left ski, -1 right ski
  u: number; // position along the ski, -1 tail .. 1 nose
  edge: number; // +1 outer edge, -1 inner edge
}

interface GrabDef {
  hands: GrabHand[];
  left: Partial<SkiPose>;
  right: Partial<SkiPose>;
  crouch: number;
  pitch: number;
  twist: number;
  roll: number;
}

const L = 1 as const;
const R = -1 as const;

/** Body shape of every grab: which hand goes where and how the skis move. */
const GRABS: Record<GrabType, GrabDef> = {
  Japan: {
    hands: [{ hand: L, ski: R, u: 0.3, edge: -1 }],
    left: { lift: 0.42, z: -0.22, pitch: 0.35, yaw: -0.3, roll: 0.2 },
    right: { lift: 0.48, z: -0.12, pitch: 0.4, yaw: 0.35, roll: -0.35 },
    crouch: 1, pitch: 0.75, twist: -0.35, roll: -0.15,
  },
  Nose: {
    hands: [{ hand: R, ski: R, u: 0.82, edge: 1 }],
    left: { lift: 0.25, z: 0.12, pitch: 0.55 },
    right: { lift: 0.32, z: 0.2, pitch: 0.7 },
    crouch: 0.75, pitch: 0.85, twist: 0.1, roll: 0.1,
  },
  Mute: {
    hands: [{ hand: L, ski: R, u: 0.38, edge: 1 }],
    left: { lift: 0.38, pitch: 0.2, yaw: 0.05 },
    right: { lift: 0.42, pitch: 0.25, yaw: 0.12, roll: 0.15 },
    crouch: 0.95, pitch: 0.7, twist: -0.4, roll: -0.1,
  },
  Indy: {
    hands: [{ hand: R, ski: L, u: 0.05, edge: -1 }],
    left: { lift: 0.45, pitch: 0.1 },
    right: { lift: 0.4, pitch: 0.05 },
    crouch: 1, pitch: 0.7, twist: 0.3, roll: 0.2,
  },
  Safety: {
    hands: [{ hand: R, ski: R, u: 0.12, edge: 1 }],
    left: { lift: 0.4, pitch: 0.12 },
    right: { lift: 0.45, pitch: 0.12 },
    crouch: 0.95, pitch: 0.65, twist: 0.15, roll: 0.2,
  },
  Truckdriver: {
    hands: [
      { hand: L, ski: L, u: 0.2, edge: 1 },
      { hand: R, ski: R, u: 0.2, edge: 1 },
    ],
    left: { lift: 0.5, z: 0.18, pitch: 0.3 },
    right: { lift: 0.5, z: 0.18, pitch: 0.3 },
    crouch: 1, pitch: 0.6, twist: 0, roll: 0,
  },
  Critical: {
    hands: [{ hand: L, ski: R, u: -0.55, edge: 1 }],
    left: { lift: 0.3, pitch: -0.15 },
    right: { lift: 0.5, z: -0.05, pitch: -0.5, yaw: -0.15, roll: 0.25 },
    crouch: 0.9, pitch: 0.55, twist: 0.6, roll: -0.35,
  },
  Tail: {
    hands: [{ hand: R, ski: R, u: -0.6, edge: 1 }],
    left: { lift: 0.4, pitch: -0.45 },
    right: { lift: 0.5, pitch: -0.55 },
    crouch: 0.95, pitch: 0.5, twist: 0.45, roll: 0.3,
  },
  Blunt: {
    hands: [{ hand: R, ski: R, u: -0.85, edge: 1 }],
    left: { lift: 0.3, pitch: -0.2 },
    right: { lift: 0.55, z: -0.1, pitch: -1.15, roll: 0.15 },
    crouch: 0.85, pitch: 0.45, twist: 0.55, roll: 0.35,
  },
};

const _up = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

/** Point a unit-height (Y-axis) cylinder from a to b. */
function placeLimb(mesh: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  mesh.position.addVectors(a, b).multiplyScalar(0.5);
  const d = _a.subVectors(b, a);
  const len = d.length();
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(_up, d.divideScalar(len || 1));
}

/** Two-bone IK: returns the middle joint, bending toward `hint`. */
function solveJoint(a: THREE.Vector3, b: THREE.Vector3, l1: number, l2: number, hint: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const d = _b.subVectors(b, a);
  const dist = Math.max(1e-3, Math.min(d.length(), l1 + l2 - 1e-3));
  const dir = d.normalize();
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const perp = hint.clone().addScaledVector(dir, -hint.dot(dir));
  if (perp.lengthSq() < 1e-6) perp.set(0, 0, 1);
  return out.copy(a).addScaledVector(dir, x).addScaledVector(perp.normalize(), h);
}

const THIGH = 0.47;
const SHIN = 0.47;
const UPPER_ARM = 0.33;
const FOREARM = 0.33;

/**
 * Procedural park skier. Everything is driven by springs and IK rather than
 * keyframes: hands are simulated in world space so they lag and swing
 * through spins, the torso winds up and lags behind the hips, knees absorb
 * landings, and every grab moves the legs and skis as well as the hand.
 */
export class SkierModel {
  /** Place at the centre of mass and rotate with the controller. */
  readonly rig = new THREE.Group();
  private body = new THREE.Group();
  private skis: Record<'L' | 'R', THREE.Group>;
  private pelvis: THREE.Mesh;
  private torso: THREE.Group;
  private head: THREE.Group;
  private limbs: Record<string, THREE.Mesh> = {};
  private poles: Record<'L' | 'R', THREE.Mesh>;
  private materials: THREE.Material[] = [];
  private geometries: THREE.BufferGeometry[] = [];

  // Springs (body-local)
  private crouch = new Spring(90, 0.45, 0.3);
  private hipX = new Spring(70, 0.5);
  private hipRoll = new Spring(80, 0.5);
  private torsoPitch = new Spring(70, 0.42, 0.3);
  private torsoTwist = new Spring(45, 0.38);
  private torsoRoll = new Spring(60, 0.4);
  private headYaw = new Spring(40, 0.5);
  private grabBlend = new Spring(260, 0.85);
  private skiSprings: Record<'L' | 'R', Record<keyof SkiPose, Spring>>;
  // Hands are simulated in world space for natural inertia.
  private hands: Record<'L' | 'R', VecSpring> = { L: new VecSpring(110, 0.42), R: new VecSpring(110, 0.42) };
  private needsSnap = true;
  private grab: GrabType = 'Mute';
  private time = 0;
  static readonly COM = 0.85;

  constructor(colors = { jacket: 0xf2a516, pants: 0x2b3646, beanie: 0xd2382a, skis: 0x18b4a6 }) {
    const mat = (color: number, rough = 0.75, metal = 0) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
      this.materials.push(m);
      return m;
    };
    const geo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geometries.push(g);
      return g;
    };
    const jacketMat = mat(colors.jacket, 0.85);
    const pantsMat = mat(colors.pants, 0.9);
    const darkMat = mat(0x16181d, 0.6);
    const skinMat = mat(0xd9a47f, 0.8);
    const beanieMat = mat(colors.beanie, 0.95);
    const goggleMat = mat(0x6fd0ff, 0.05, 0.9);
    const skiMat = mat(colors.skis, 0.35, 0.15);
    const skiBase = mat(0x111111, 0.4);
    const poleMat = mat(0xcfd3da, 0.3, 0.8);

    this.rig.add(this.body);
    this.body.position.y = -SkierModel.COM;

    const limb = (r: number, m: THREE.Material, taper = 0.85) => {
      const mesh = new THREE.Mesh(geo(new THREE.CylinderGeometry(r, r * taper, 1, 10)), m);
      mesh.castShadow = true;
      this.body.add(mesh);
      return mesh;
    };

    const makeSki = (): THREE.Group => {
      const g = new THREE.Group();
      const ski = new THREE.Mesh(geo(new THREE.BoxGeometry(0.1, 0.022, 1.5)), skiMat);
      ski.castShadow = true;
      const base = new THREE.Mesh(geo(new THREE.BoxGeometry(0.1, 0.006, 1.5)), skiBase);
      base.position.y = -0.013;
      g.add(ski, base);
      // Twin tips: both ends turn up.
      for (const s of [1, -1]) {
        const tip = new THREE.Mesh(geo(new THREE.BoxGeometry(0.1, 0.022, 0.2)), skiMat);
        tip.position.set(0, 0.035, s * 0.84);
        tip.rotation.x = -s * 0.42;
        tip.castShadow = true;
        g.add(tip);
      }
      const boot = new THREE.Mesh(geo(new THREE.BoxGeometry(0.14, 0.22, 0.32)), darkMat);
      boot.position.set(0, 0.12, -0.01);
      boot.castShadow = true;
      const binding = new THREE.Mesh(geo(new THREE.BoxGeometry(0.11, 0.04, 0.42)), poleMat);
      binding.position.set(0, 0.02, 0);
      g.add(boot, binding);
      this.body.add(g);
      return g;
    };
    this.skis = { L: makeSki(), R: makeSki() };
    const skiSprings = () => ({
      lift: new Spring(160, 0.6),
      z: new Spring(160, 0.6),
      pitch: new Spring(140, 0.55),
      yaw: new Spring(140, 0.55),
      roll: new Spring(140, 0.55),
    });
    this.skiSprings = { L: skiSprings(), R: skiSprings() };

    this.pelvis = new THREE.Mesh(geo(new THREE.SphereGeometry(0.16, 12, 8)), pantsMat);
    this.pelvis.scale.set(1.15, 0.8, 0.9);
    this.pelvis.castShadow = true;
    this.body.add(this.pelvis);

    // Baggy jacket: a wide capsule with a hood bump.
    this.torso = new THREE.Group();
    const jacket = new THREE.Mesh(geo(new THREE.CapsuleGeometry(0.2, 0.36, 6, 12)), jacketMat);
    jacket.position.y = 0.27;
    jacket.scale.set(1.08, 1, 0.82);
    jacket.castShadow = true;
    const hood = new THREE.Mesh(geo(new THREE.SphereGeometry(0.13, 10, 8)), jacketMat);
    hood.position.set(0, 0.56, -0.1);
    hood.scale.set(1.2, 0.7, 0.8);
    this.torso.add(jacket, hood);
    this.body.add(this.torso);

    this.head = new THREE.Group();
    const face = new THREE.Mesh(geo(new THREE.SphereGeometry(0.115, 14, 10)), skinMat);
    const beanie = new THREE.Mesh(geo(new THREE.SphereGeometry(0.125, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55)), beanieMat);
    beanie.position.y = 0.02;
    const pom = new THREE.Mesh(geo(new THREE.SphereGeometry(0.035, 8, 6)), beanieMat);
    pom.position.y = 0.15;
    const goggles = new THREE.Mesh(geo(new THREE.BoxGeometry(0.21, 0.07, 0.07)), goggleMat);
    goggles.position.set(0, 0.03, 0.095);
    const strap = new THREE.Mesh(geo(new THREE.TorusGeometry(0.118, 0.012, 6, 18)), darkMat);
    strap.position.y = 0.03;
    strap.rotation.x = Math.PI / 2;
    this.head.add(face, beanie, pom, goggles, strap);
    face.castShadow = true;
    this.body.add(this.head);

    for (const side of ['L', 'R']) {
      this.limbs[`thigh${side}`] = limb(0.1, pantsMat, 0.9);
      this.limbs[`shin${side}`] = limb(0.09, pantsMat, 0.95);
      this.limbs[`knee${side}`] = new THREE.Mesh(geo(new THREE.SphereGeometry(0.092, 8, 6)), pantsMat);
      this.limbs[`upper${side}`] = limb(0.075, jacketMat, 0.9);
      this.limbs[`fore${side}`] = limb(0.07, jacketMat, 0.85);
      this.limbs[`elbow${side}`] = new THREE.Mesh(geo(new THREE.SphereGeometry(0.07, 8, 6)), jacketMat);
      this.limbs[`hand${side}`] = new THREE.Mesh(geo(new THREE.SphereGeometry(0.058, 8, 6)), darkMat);
      for (const k of ['knee', 'elbow', 'hand']) this.body.add(this.limbs[`${k}${side}`]);
    }
    const poleGeo = geo(new THREE.CylinderGeometry(0.011, 0.011, 1, 6));
    this.poles = { L: new THREE.Mesh(poleGeo, poleMat), R: new THREE.Mesh(poleGeo, poleMat) };
    this.body.add(this.poles.L, this.poles.R);
  }

  /** Landing impact (m/s into the slope): knees and hips soak it up. */
  absorb(impact: number): void {
    this.crouch.v += Math.min(6, impact * 0.32);
    this.torsoPitch.v += Math.min(4, impact * 0.18);
    for (const h of Object.values(this.hands)) h.v.y -= impact * 0.25;
  }

  /** Call after teleports so the simulated parts don't fly across the map. */
  snap(): void {
    this.needsSnap = true;
  }

  update(dt: number, p: SkierPose): void {
    if (dt <= 0) {
      this.rig.updateMatrixWorld(true);
      return;
    }
    this.time += dt;
    // Substep the springs so they stay stable at low frame rates.
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) this.simulate(h, p);
    this.pose(p);
  }

  private simulate(dt: number, p: SkierPose): void {
    if (p.grab) this.grab = p.grab;
    const g = this.grabBlend.step(p.grab ? 1 : 0, dt);
    const def = GRABS[this.grab];

    // Loose stance: deeper when tucking, softer when in the air, extra
    // tuck while flipping.
    let crouchT = p.crouch;
    if (p.airborne) crouchT = 0.45 + Math.min(0.35, Math.abs(p.flipVel) * 0.06);
    if (p.grinding) crouchT = 0.4;
    crouchT += (def.crouch - crouchT) * g;
    // Speed chatter and a lazy idle bob.
    const chatter = p.airborne || p.crashed ? 0 : Math.sin(this.time * 23) * Math.min(0.02, p.speed * 0.0008);
    const bob = Math.sin(this.time * 1.7) * 0.015;
    this.crouch.k = p.crashed ? 20 : 90;
    this.crouch.step(crouchT + chatter + bob, dt);

    this.hipX.step(p.airborne ? 0 : p.lean * 0.16 + (p.grinding ? p.balance * 0.12 : 0), dt);
    this.hipRoll.step(p.airborne ? 0 : p.lean * 0.12, dt);

    let pitchT = 0.18 + this.crouch.x * 0.45;
    let twistT = 0;
    let rollT = p.airborne ? 0 : p.lean * 0.22;
    if (p.airborne) {
      // Upper body leads the spin, then relaxes once it settles.
      twistT = THREE.MathUtils.clamp(p.spinVel * 0.075, -0.6, 0.6);
      pitchT += Math.max(0, p.flipVel) * 0.03;
    } else {
      // Counter-rotate into turns, wind up before spinning, look downhill when switch.
      twistT = -p.lean * 0.28 - p.spinIntent * 0.55 + (p.switchRiding ? 0.55 : 0);
    }
    if (p.grinding) {
      twistT = 0.35 * Math.sign(p.balance || 1) * Math.min(1, Math.abs(p.balance) * 2) + (p.switchRiding ? 0.5 : 0);
      rollT = -p.balance * 0.35;
    }
    pitchT += (def.pitch - pitchT) * g;
    twistT += (def.twist - twistT) * g;
    rollT += (def.roll - rollT) * g;
    this.torsoPitch.step(pitchT, dt);
    this.torsoTwist.step(twistT, dt);
    this.torsoRoll.step(rollT, dt);
    this.headYaw.step(p.switchRiding && !p.airborne ? 1.25 : -this.torsoTwist.x * 0.5, dt);

    for (const side of ['L', 'R'] as const) {
      const s = this.skiSprings[side];
      const gs = side === 'L' ? def.left : def.right;
      const inside = (side === 'L' ? 1 : -1) * Math.sign(p.lean) > 0;
      // Inside ski slightly ahead and lighter in a carve; skis edge with the lean.
      const groundZ = !p.airborne && Math.abs(p.lean) > 0.1 ? (inside ? 0.07 : -0.03) : 0;
      const airLift = p.airborne ? 0.12 : 0;
      const airPitch = p.airborne ? -p.flipVel * 0.02 : 0;
      s.lift.step(airLift + ((gs.lift ?? airLift) - airLift) * g, dt);
      s.z.step(groundZ + ((gs.z ?? 0) - groundZ) * g, dt);
      s.pitch.step(airPitch + ((gs.pitch ?? 0) - airPitch) * g, dt);
      s.yaw.step((gs.yaw ?? 0) * g, dt);
      s.roll.step(p.lean * 0.4 * (p.airborne ? 0 : 1) + (gs.roll ?? 0) * g, dt);
    }

    // Hands: spring toward their pose target in world space.
    this.layoutSkis();
    this.rig.updateMatrixWorld(true);
    for (const side of ['L', 'R'] as const) {
      const sx = side === 'L' ? 1 : -1;
      const target = this.handTarget(sx, p, g, def);
      this.body.localToWorld(target);
      const spring = this.hands[side];
      const grabbing = g > 0.3 && def.hands.some((gh) => gh.hand === sx);
      spring.k = p.crashed ? 25 : grabbing ? 420 : p.airborne ? 70 : 110;
      spring.zeta = grabbing ? 0.9 : 0.42;
      if (this.needsSnap || spring.x.distanceToSquared(target) > 9) spring.snap(target);
      spring.step(target, dt);
    }
    this.needsSnap = false;
  }

  private layoutSkis(): void {
    const stance = 0.15;
    for (const side of ['L', 'R'] as const) {
      const sx = side === 'L' ? 1 : -1;
      const s = this.skiSprings[side];
      const ski = this.skis[side];
      ski.position.set(sx * stance, s.lift.x, s.z.x);
      ski.rotation.set(-s.pitch.x, s.yaw.x * sx, -s.roll.x, 'YXZ');
    }
  }

  private hipPosition(out: THREE.Vector3): THREE.Vector3 {
    const c = this.crouch.x;
    return out.set(this.hipX.x, 0.98 - c * 0.42, -0.02 - c * 0.06);
  }

  private torsoQuat(out: THREE.Quaternion): THREE.Quaternion {
    _e.set(this.torsoPitch.x, this.torsoTwist.x, -this.torsoRoll.x, 'YXZ');
    return out.setFromEuler(_e);
  }

  /** Point on a ski in body space (u: -1 tail .. 1 nose). */
  private skiPoint(ski: 1 | -1, u: number, edge: number, out: THREE.Vector3): THREE.Vector3 {
    const g = this.skis[ski === 1 ? 'L' : 'R'];
    out.set(edge * ski * 0.06, 0.05, u * 0.8);
    out.applyEuler(g.rotation).add(g.position);
    return out;
  }

  private handTarget(sx: number, p: SkierPose, g: number, def: GrabDef): THREE.Vector3 {
    const hip = this.hipPosition(new THREE.Vector3());
    const tq = this.torsoQuat(_q);
    // Relaxed park arms: low, wide and a little forward.
    const rest = new THREE.Vector3(sx * 0.42, 0.12, 0.2);
    if (p.airborne) rest.set(sx * 0.55, 0.32, 0.05);
    if (p.grinding) rest.set(sx * 0.62, 0.38 + p.balance * sx * 0.25, 0.1);
    if (p.crashed) rest.set(sx * 0.6, 0.6, -0.1);
    if (p.brake && !p.airborne) rest.set(sx * 0.48, 0.2, 0.32);
    rest.applyQuaternion(tq).add(hip);
    if (g < 0.01) return rest;
    const gh = def.hands.find((h) => h.hand === sx);
    if (!gh) {
      // Free hand reaches out for style and balance.
      const free = new THREE.Vector3(sx * 0.7, 0.42, -0.15).applyQuaternion(tq).add(hip);
      return rest.lerp(free, g);
    }
    return rest.lerp(this.skiPoint(gh.ski, gh.u, gh.edge, new THREE.Vector3()), g);
  }

  private pose(p: SkierPose): void {
    this.layoutSkis();
    const hip = this.hipPosition(new THREE.Vector3());
    const tq = this.torsoQuat(new THREE.Quaternion());
    this.pelvis.position.copy(hip);
    this.pelvis.rotation.set(0, this.torsoTwist.x * 0.35, -this.hipRoll.x);
    this.torso.position.copy(hip);
    this.torso.quaternion.copy(tq);
    const neck = new THREE.Vector3(0, 0.62, 0.02).applyQuaternion(tq).add(hip);
    this.head.position.copy(neck).add(new THREE.Vector3(0, 0.1, 0.03));
    this.head.quaternion.copy(tq).multiply(_q.setFromEuler(_e.set(-this.torsoPitch.x * 0.6, this.headYaw.x, 0)));

    const knee = new THREE.Vector3();
    const elbow = new THREE.Vector3();
    for (const side of ['L', 'R'] as const) {
      const sx = side === 'L' ? 1 : -1;
      // Legs: hip socket to the boot, knees forward and slightly apart.
      const hipJ = new THREE.Vector3(sx * 0.1, -0.04, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), -this.hipRoll.x).add(hip);
      const ski = this.skis[side];
      const foot = new THREE.Vector3(0, 0.2, 0).applyEuler(ski.rotation).add(ski.position);
      solveJoint(hipJ, foot, THIGH, SHIN, new THREE.Vector3(sx * 0.25, 0, 1), knee);
      placeLimb(this.limbs[`thigh${side}`], hipJ, knee);
      placeLimb(this.limbs[`shin${side}`], knee, foot);
      this.limbs[`knee${side}`].position.copy(knee);

      // Arms: shoulder to the simulated hand.
      const shoulder = new THREE.Vector3(sx * 0.22, 0.5, 0).applyQuaternion(tq).add(hip);
      const hand = this.body.worldToLocal(this.hands[side].x.clone());
      const reach = UPPER_ARM + FOREARM - 0.01;
      if (hand.distanceTo(shoulder) > reach) hand.sub(shoulder).setLength(reach).add(shoulder);
      solveJoint(shoulder, hand, UPPER_ARM, FOREARM, new THREE.Vector3(sx * 0.5, -0.6, -0.5), elbow);
      placeLimb(this.limbs[`upper${side}`], shoulder, elbow);
      placeLimb(this.limbs[`fore${side}`], elbow, hand);
      this.limbs[`elbow${side}`].position.copy(elbow);
      this.limbs[`hand${side}`].position.copy(hand);

      // Poles hang from the hands and trail behind.
      const tip = p.airborne || p.grinding ? new THREE.Vector3(sx * 0.35, -0.35, -0.85) : new THREE.Vector3(sx * 0.12, -0.7, -0.7);
      tip.normalize().applyQuaternion(_q.setFromEuler(_e.set(0, this.torsoTwist.x * 0.6, 0)));
      placeLimb(this.poles[side], hand, hand.clone().addScaledVector(tip, 1.1));
    }
  }

  dispose(): void {
    this.materials.forEach((m) => m.dispose());
    this.geometries.forEach((g) => g.dispose());
  }
}
