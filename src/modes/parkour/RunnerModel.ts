import * as THREE from 'three';
import { Spring, VecSpring, placeLimb, solveJoint, substep } from '../../shared/animation/procedural';
import type { ParkourController } from './ParkourController';

const THIGH = 0.45;
const SHIN = 0.45;
const UPPER_ARM = 0.3;
const FOREARM = 0.3;
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

/**
 * Procedural freerunner: a stride-driven run cycle plus springs, so the
 * body leans into acceleration, arms pump and trail, and hard landings
 * compress the legs. Rig origin is at the feet; yaw follows the controller.
 */
export class RunnerModel {
  readonly rig = new THREE.Group();
  private body = new THREE.Group();
  private pelvis: THREE.Mesh;
  private torso: THREE.Group;
  private head: THREE.Group;
  private limbs: Record<string, THREE.Mesh> = {};
  private materials: THREE.Material[] = [];
  private geometries: THREE.BufferGeometry[] = [];
  private hipY = new Spring(160, 0.45, 0.95);
  private lean = new Spring(60, 0.6);
  private roll = new Spring(60, 0.6);
  private twist = new Spring(80, 0.5);
  private bodyPitch = new Spring(120, 0.7);
  private bodyRoll = new Spring(90, 0.7);
  private hands = { L: new VecSpring(160, 0.45), R: new VecSpring(160, 0.45) };
  private feet = { L: new VecSpring(400, 0.8), R: new VecSpring(400, 0.8) };
  private needsSnap = true;
  private lastSpeed = 0;
  private yaw = 0;
  private time = 0;

  constructor(colors = { top: 0x2f6fde, pants: 0x2b2b30, shoes: 0xf2f2f2, cap: 0x111111 }) {
    const mat = (color: number, rough = 0.8, metal = 0) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
      this.materials.push(m);
      return m;
    };
    const geo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geometries.push(g);
      return g;
    };
    const topMat = mat(colors.top);
    const pantsMat = mat(colors.pants, 0.9);
    const skinMat = mat(0xc98d68);
    const shoeMat = mat(colors.shoes, 0.6);
    const capMat = mat(colors.cap, 0.7);
    this.rig.add(this.body);

    const limb = (r: number, m: THREE.Material, taper = 0.85) => {
      const mesh = new THREE.Mesh(geo(new THREE.CylinderGeometry(r, r * taper, 1, 10)), m);
      mesh.castShadow = true;
      this.body.add(mesh);
      return mesh;
    };
    this.pelvis = new THREE.Mesh(geo(new THREE.SphereGeometry(0.15, 12, 8)), pantsMat);
    this.pelvis.scale.set(1.1, 0.8, 0.85);
    this.pelvis.castShadow = true;
    this.body.add(this.pelvis);

    this.torso = new THREE.Group();
    const chest = new THREE.Mesh(geo(new THREE.CapsuleGeometry(0.17, 0.32, 6, 12)), topMat);
    chest.position.y = 0.26;
    chest.scale.set(1.05, 1, 0.75);
    chest.castShadow = true;
    const hood = new THREE.Mesh(geo(new THREE.SphereGeometry(0.12, 10, 8)), topMat);
    hood.position.set(0, 0.5, -0.1);
    hood.scale.set(1.1, 0.6, 0.7);
    this.torso.add(chest, hood);
    this.body.add(this.torso);

    this.head = new THREE.Group();
    const face = new THREE.Mesh(geo(new THREE.SphereGeometry(0.11, 14, 10)), skinMat);
    const cap = new THREE.Mesh(geo(new THREE.SphereGeometry(0.118, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)), capMat);
    cap.position.y = 0.015;
    const brim = new THREE.Mesh(geo(new THREE.BoxGeometry(0.17, 0.015, 0.12)), capMat);
    brim.position.set(0, 0.03, 0.12);
    this.head.add(face, cap, brim);
    face.castShadow = true;
    this.body.add(this.head);

    for (const side of ['L', 'R']) {
      this.limbs[`thigh${side}`] = limb(0.085, pantsMat, 0.85);
      this.limbs[`shin${side}`] = limb(0.07, pantsMat, 0.85);
      this.limbs[`knee${side}`] = new THREE.Mesh(geo(new THREE.SphereGeometry(0.075, 8, 6)), pantsMat);
      this.limbs[`upper${side}`] = limb(0.06, topMat, 0.9);
      this.limbs[`fore${side}`] = limb(0.05, skinMat, 0.85);
      this.limbs[`elbow${side}`] = new THREE.Mesh(geo(new THREE.SphereGeometry(0.058, 8, 6)), topMat);
      this.limbs[`hand${side}`] = new THREE.Mesh(geo(new THREE.SphereGeometry(0.05, 8, 6)), skinMat);
      const shoe = new THREE.Mesh(geo(new THREE.BoxGeometry(0.11, 0.09, 0.27)), shoeMat);
      shoe.castShadow = true;
      this.limbs[`shoe${side}`] = shoe;
      for (const k of ['knee', 'elbow', 'hand', 'shoe']) this.body.add(this.limbs[`${k}${side}`]);
    }
  }

  snap(): void {
    this.needsSnap = true;
  }

  /** Landing impact: legs compress and arms drop. */
  absorb(drop: number): void {
    this.hipY.v -= Math.min(5, 1 + drop * 0.6);
    this.hands.L.v.y -= drop * 0.6;
    this.hands.R.v.y -= drop * 0.6;
  }

  update(dt: number, c: ParkourController): void {
    if (dt <= 0) return;
    this.time += dt;
    // Body yaw follows the controller (wrapped to the nearest turn).
    let d = c.yaw - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * 18);
    this.rig.position.copy(c.position);
    this.rig.rotation.set(0, this.yaw, 0);
    const accel = (c.speed - this.lastSpeed) / dt;
    this.lastSpeed = c.speed;
    substep(dt, (h) => this.simulate(h, c, accel));
    this.pose(c);
  }

  private simulate(dt: number, c: ParkourController, accel: number): void {
    const s = c.state;
    const speed = c.speed;
    const run = Math.min(1, speed / 8.6);
    let hipT = 0.95 - run * 0.06;
    let leanT = 0.1 + run * 0.3 + THREE.MathUtils.clamp(accel * 0.02, -0.15, 0.2);
    let rollT = 0;
    let pitchT = 0;
    let bodyRollT = 0;
    if (s === 'air') {
      hipT = 0.8;
      leanT = 0.15;
    } else if (s === 'slide') {
      hipT = 0.35;
      leanT = -0.55;
    } else if (s === 'roll') {
      hipT = 0.45;
      leanT = 0.9;
      pitchT = (c.stateTime / 0.55) * Math.PI * 2;
    } else if (s === 'stumble') {
      hipT = 0.5;
      leanT = 0.7;
    } else if (s === 'wallrun') {
      bodyRollT = c.wallSide * 0.45;
      leanT = 0.25;
    } else if (s === 'hang') {
      hipT = 1.0;
      leanT = 0.05;
    } else if (s === 'climb') {
      leanT = -0.1;
    } else if (s === 'vault' || s === 'mantle') {
      hipT = 0.7;
      leanT = 0.5;
      rollT = s === 'vault' ? 0.5 : 0;
    } else if (s === 'fallen') {
      leanT = -0.4;
    }
    if (c.flipping) pitchT = -c.flipAngle;
    this.hipY.step(hipT, dt);
    this.lean.step(leanT, dt);
    this.roll.step(rollT, dt);
    this.twist.step(s === 'ground' ? Math.sin(c.stride * Math.PI / 1.3) * 0.25 * run : 0, dt);
    // Big rotations (rolls, flips) track exactly, the rest springs.
    if (s === 'roll' || c.flipping) this.bodyPitch.snap(pitchT);
    else this.bodyPitch.step(0, dt);
    this.bodyRoll.step(bodyRollT, dt);

    this.rig.updateMatrixWorld(true);
    const phase = (c.stride / 1.3) * Math.PI; // one step per 1.3 m
    for (const side of ['L', 'R'] as const) {
      const sx = side === 'L' ? 1 : -1;
      const ph = phase + (side === 'L' ? 0 : Math.PI);
      const foot = new THREE.Vector3(sx * 0.12, 0, 0);
      const hand = new THREE.Vector3(sx * 0.3, 0.95, 0.05);
      if (s === 'ground' || s === 'wallrun' || s === 'climb') {
        const amp = s === 'climb' ? 0.2 : 0.15 + run * 0.45;
        foot.z = Math.sin(ph) * amp;
        foot.y = Math.max(0, Math.cos(ph)) * (0.08 + run * 0.3);
        hand.set(sx * 0.27, 0.95 + run * 0.12, -Math.sin(ph) * (0.12 + run * 0.35) + 0.1);
        if (s === 'climb') {
          foot.set(sx * 0.12, Math.max(0, Math.cos(ph)) * 0.4 + 0.1, 0.25);
          hand.set(sx * 0.25, 1.7 + Math.sin(ph) * 0.25, 0.35);
        }
        if (s === 'wallrun') hand.x += -c.wallSide * 0.25;
      } else if (s === 'air') {
        foot.set(sx * 0.14, 0.25 + (sx > 0 ? 0.1 : 0), sx * 0.12);
        hand.set(sx * 0.45, 1.25, 0.1);
        if (c.flipping) {
          foot.set(sx * 0.12, 0.55, 0.15);
          hand.set(sx * 0.2, 0.75, 0.35);
        }
      } else if (s === 'slide') {
        foot.set(sx * 0.12, sx > 0 ? 0.05 : 0.0, sx > 0 ? 0.75 : 0.15);
        hand.set(sx * 0.35, sx > 0 ? 0.25 : 0.65, sx > 0 ? -0.35 : 0.3);
      } else if (s === 'hang') {
        foot.set(sx * 0.14, 0.05 + Math.sin(this.time * 2 + sx) * 0.03, 0.15);
        hand.set(sx * 0.25, 1.95, 0.3);
      } else if (s === 'vault' || s === 'mantle') {
        foot.set(sx * 0.15, 0.45, s === 'vault' ? -0.1 : 0.1);
        hand.set(sx * 0.25, 0.55, 0.35);
      } else if (s === 'roll' || s === 'stumble') {
        foot.set(sx * 0.13, 0.15, 0.1);
        hand.set(sx * 0.3, 0.6, 0.35);
      } else if (s === 'fallen') {
        foot.set(sx * 0.25, 0.1 + Math.sin(this.time * 12 + sx) * 0.2, Math.cos(this.time * 10 + sx) * 0.3);
        hand.set(sx * 0.6, 1.4 + Math.sin(this.time * 14 + sx) * 0.3, Math.cos(this.time * 11 + sx) * 0.3);
      }
      this.body.localToWorld(hand);
      this.body.localToWorld(foot);
      const hs = this.hands[side];
      const fs = this.feet[side];
      if (this.needsSnap || hs.x.distanceToSquared(hand) > 9) hs.snap(hand);
      if (this.needsSnap || fs.x.distanceToSquared(foot) > 9) fs.snap(foot);
      hs.k = s === 'hang' || s === 'climb' || s === 'vault' || s === 'mantle' ? 600 : 160;
      hs.step(hand, dt);
      fs.step(foot, dt);
    }
    this.needsSnap = false;
  }

  private pose(c: ParkourController): void {
    // Whole-body rotations (flip/roll pitch, wall-run tilt) pivot at the hips.
    const hipH = this.hipY.x;
    const pivot = new THREE.Vector3(0, c.state === 'roll' ? 0.5 : hipH, 0);
    _q.setFromEuler(_e.set(this.bodyPitch.x, 0, this.bodyRoll.x));
    this.body.position.copy(pivot).sub(pivot.clone().applyQuaternion(_q));
    this.body.quaternion.copy(_q);
    this.body.updateMatrixWorld(true);

    const hip = new THREE.Vector3(0, hipH, -0.02);
    const tq = new THREE.Quaternion().setFromEuler(_e.set(this.lean.x, this.twist.x, this.roll.x, 'YXZ'));
    this.pelvis.position.copy(hip);
    this.pelvis.rotation.set(0, -this.twist.x * 0.5, 0);
    this.torso.position.copy(hip);
    this.torso.quaternion.copy(tq);
    const neck = new THREE.Vector3(0, 0.56, 0.02).applyQuaternion(tq).add(hip);
    this.head.position.copy(neck).add(new THREE.Vector3(0, 0.1, 0.02));
    this.head.quaternion.copy(tq).multiply(_q.setFromEuler(_e.set(-this.lean.x * 0.6, -this.twist.x * 0.6, 0)));

    const joint = new THREE.Vector3();
    for (const side of ['L', 'R'] as const) {
      const sx = side === 'L' ? 1 : -1;
      const hipJ = new THREE.Vector3(sx * 0.1, -0.05, 0).add(hip);
      const foot = this.body.worldToLocal(this.feet[side].x.clone());
      const legReach = THIGH + SHIN - 0.01;
      if (foot.distanceTo(hipJ) > legReach) foot.sub(hipJ).setLength(legReach).add(hipJ);
      const ankle = foot.clone().add(new THREE.Vector3(0, 0.08, 0));
      solveJoint(hipJ, ankle, THIGH, SHIN, new THREE.Vector3(sx * 0.1, 0, 1), joint);
      placeLimb(this.limbs[`thigh${side}`], hipJ, joint);
      placeLimb(this.limbs[`shin${side}`], joint, ankle);
      this.limbs[`knee${side}`].position.copy(joint);
      const shoe = this.limbs[`shoe${side}`];
      shoe.position.copy(ankle).add(new THREE.Vector3(0, -0.04, 0.05));
      shoe.rotation.set(0, 0, 0);

      const shoulder = new THREE.Vector3(sx * 0.2, 0.47, 0).applyQuaternion(tq).add(hip);
      const hand = this.body.worldToLocal(this.hands[side].x.clone());
      const reach = UPPER_ARM + FOREARM - 0.01;
      if (hand.distanceTo(shoulder) > reach) hand.sub(shoulder).setLength(reach).add(shoulder);
      solveJoint(shoulder, hand, UPPER_ARM, FOREARM, new THREE.Vector3(sx * 0.3, -0.4, -0.8), joint);
      placeLimb(this.limbs[`upper${side}`], shoulder, joint);
      placeLimb(this.limbs[`fore${side}`], joint, hand);
      this.limbs[`elbow${side}`].position.copy(joint);
      this.limbs[`hand${side}`].position.copy(hand);
    }
  }

  dispose(): void {
    this.materials.forEach((m) => m.dispose());
    this.geometries.forEach((g) => g.dispose());
  }
}
