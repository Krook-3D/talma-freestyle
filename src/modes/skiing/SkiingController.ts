import * as THREE from 'three';
import type { MovementController } from '../../shared/movement/MovementController';
import type { GrindFeature, SkiTerrain } from './SkiTerrain';

export type SkiState = 'ground' | 'air' | 'grind' | 'crashed';
export const GRAB_TYPES = ['Japan', 'Nose', 'Mute', 'Indy', 'Safety', 'Truckdriver', 'Critical', 'Tail', 'Blunt'] as const;
export type GrabType = (typeof GRAB_TYPES)[number];
export type GrindStyle = '50-50' | 'Switch 50-50' | 'Slide';
export type LandingQuality = 'perfect' | 'clean' | 'sketchy';

/** Device-independent rider intent, produced from keyboard (or gamepad later). */
export interface SkiIntent {
  steer: number; // -1 left .. 1 right
  tuck: boolean;
  brake: boolean;
  boost: boolean;
  jump: boolean; // consumed by the controller
  spin: number; // -1 left .. 1 right
  flip: number; // -1 front .. 1 back
  grab: GrabType | null;
}

export interface AirReport {
  /** Signed rotation around the vertical axis, radians (+ = left). */
  spin: number;
  /** Signed flip rotation, radians (+ = backflip). */
  flip: number;
  grabs: Map<GrabType, number>;
  airtime: number;
  switchTakeoff: boolean;
}

export interface LandingReport {
  quality: LandingQuality;
  impact: number;
  air: AirReport;
  landedSwitch: boolean;
}

export interface GrindReport {
  feature: GrindFeature;
  style: GrindStyle;
  time: number;
  distance: number;
  bailed: boolean;
}

export interface SkiEvents {
  takeoff(): void;
  land(r: LandingReport): void;
  crash(reason: string, air: AirReport | null): void;
  respawn(): void;
  grindStart(feature: GrindFeature, style: GrindStyle, airBefore: AirReport | null): void;
  grindEnd(r: GrindReport): void;
}

export const SKI_TUNING = {
  gravity: 9.81,
  friction: 0.05,
  brakeFriction: 0.45,
  drag: 0.0075,
  tuckDrag: 0.0048,
  airDrag: 0.0025,
  edgeGrip: 9,
  carveReturn: 0.55,
  turnRate: 2.6,
  ollie: 4.6,
  skateAccel: 4.5,
  skateMaxSpeed: 12,
  spinRate: 7.5,
  flipRate: 5.6,
  landTolerance: 1.0, // rad, beyond this you crash
  maxImpact: 16, // m/s into the slope
  crashTime: 2.0,
  comHeight: 0.85,
};

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();

export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function yawOf(v: THREE.Vector3): number {
  return Math.atan2(v.x, v.z);
}

/**
 * Freestyle skiing physics. Knows nothing about scoring or rendering: it
 * simulates the rider and reports takeoffs, landings, crashes and grinds
 * through SkiEvents. Implements the shared MovementController contract.
 */
export class SkiingController implements MovementController {
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  readonly travelDirection = new THREE.Vector3(0, 0, 1);
  /** Orientation of the rider's body (pivot at the centre of mass). */
  readonly orientation = new THREE.Quaternion();
  readonly normal = new THREE.Vector3(0, 1, 0);

  state: SkiState = 'ground';
  intent: SkiIntent = { steer: 0, tuck: false, brake: false, boost: false, jump: false, spin: 0, flip: 0, grab: null };
  /** Yaw the rider's chest/ski tips point at. */
  skiYaw = 0;
  /** Visual lean into turns, -1..1. */
  lean = 0;
  /** Effort of the edges (for spray and sound), 0..1. */
  carveEffort = 0;

  // Air state
  spin = 0;
  flip = 0;
  /** Current rotation rates (rad/s), used by the animation layer. */
  spinVel = 0;
  flipVel = 0;
  private takeoffYaw = 0;
  private yawOffset = 0;
  airtime = 0;
  private switchTakeoff = false;
  private grabs = new Map<GrabType, number>();
  currentGrab: GrabType | null = null;

  // Grind state
  grindFeature: GrindFeature | null = null;
  grindStyle: GrindStyle = '50-50';
  balance = 0;
  private balanceVel = 0;
  private grindDir = new THREE.Vector3();
  private grindSpeed = 0;
  private grindYaw = 0;
  private grindTime = 0;
  private grindDistance = 0;
  private grindCooldown = 0;

  crashTimer = 0;
  readonly crashSpin = new THREE.Vector3();

  constructor(private terrain: SkiTerrain, private events: SkiEvents) {
    this.reset();
  }

  get grounded(): boolean {
    return this.state === 'ground' || this.state === 'grind';
  }

  get speed(): number {
    return this.velocity.length();
  }

  get isSwitch(): boolean {
    const v = _a.set(this.velocity.x, 0, this.velocity.z);
    if (v.lengthSq() < 0.5) return false;
    return Math.cos(this.skiYaw - yawOf(v)) < 0;
  }

  reset(): void {
    const s = this.terrain.start;
    this.place(s.position, s.heading, 0);
  }

  private place(p: THREE.Vector3, heading: number, speed: number): void {
    this.position.copy(p);
    this.skiYaw = heading;
    this.velocity.set(Math.sin(heading), 0, Math.cos(heading)).multiplyScalar(speed);
    this.travelDirection.set(Math.sin(heading), 0, Math.cos(heading));
    this.state = 'ground';
    this.spin = this.flip = this.spinVel = this.flipVel = this.yawOffset = 0;
    this.grindFeature = null;
    this.currentGrab = null;
    this.terrain.normalAt(p.x, p.z, this.normal);
    this.updateOrientation();
  }

  fixedUpdate(dt: number): void {
    switch (this.state) {
      case 'ground':
        this.updateGround(dt);
        break;
      case 'air':
        this.updateAir(dt);
        break;
      case 'grind':
        this.updateGrind(dt);
        break;
      case 'crashed':
        this.updateCrashed(dt);
        break;
    }
    this.intent.jump = false;
    this.grindCooldown = Math.max(0, this.grindCooldown - dt);
    const h = _a.set(this.velocity.x, 0, this.velocity.z);
    if (h.lengthSq() > 0.25 && this.state !== 'crashed') this.travelDirection.copy(h.normalize());
    this.updateOrientation();
  }

  // ------------------------------------------------------------- ground

  private updateGround(dt: number): void {
    const T = SKI_TUNING;
    const it = this.intent;
    const n = this.terrain.normalAt(this.position.x, this.position.z, this.normal);
    const speed = this.velocity.length();

    // Steering rotates the skis; edge grip then bends the velocity.
    const rate = (T.turnRate * (it.brake ? 1.3 : 1)) / (1 + speed * 0.035);
    this.skiYaw -= it.steer * rate * dt;
    this.lean += (-it.steer * Math.min(1, speed / 10) - this.lean) * (1 - Math.exp(-8 * dt));

    const fwd = _a.set(Math.sin(this.skiYaw), 0, Math.cos(this.skiYaw));
    fwd.addScaledVector(n, -fwd.dot(n)).normalize();
    const side = _b.crossVectors(n, fwd).normalize();

    // Gravity along the slope.
    this.velocity.addScaledVector(UP, -T.gravity * dt);
    this.velocity.addScaledVector(n, -this.velocity.dot(n));

    // Edge grip: remove sideways slip relative to the skis.
    let vLong = this.velocity.dot(fwd);
    const vLat = this.velocity.dot(side);
    const grip = it.brake ? 3.5 : T.edgeGrip;
    const newLat = vLat * Math.exp(-grip * dt);
    const lost = Math.abs(vLat) - Math.abs(newLat);
    vLong += Math.sign(vLong || 1) * lost * (it.brake ? 0 : T.carveReturn);
    this.carveEffort = Math.min(1, Math.abs(vLat) / 4 + (it.brake ? Math.min(1, speed / 8) : 0));
    this.velocity.copy(fwd).multiplyScalar(vLong).addScaledVector(side, newLat);

    // Skating push on flats.
    if (it.boost && !it.brake && speed < T.skateMaxSpeed) {
      this.velocity.addScaledVector(fwd, Math.sign(vLong || 1) * T.skateAccel * dt);
    }

    // Friction and air drag.
    const s = this.velocity.length();
    if (s > 0) {
      const mu = T.friction + (it.brake ? T.brakeFriction : 0);
      const k = it.tuck && !it.brake ? T.tuckDrag : T.drag + (it.brake ? 0.004 : 0);
      const decel = mu * T.gravity * n.y + k * s * s;
      const ns = Math.max(0, s - decel * dt);
      this.velocity.multiplyScalar(ns / s);
    }

    if (it.jump) {
      this.velocity.addScaledVector(n, T.ollie).addScaledVector(UP, 0.4);
      this.position.addScaledVector(n, 0.05);
      this.takeoff();
      return;
    }

    this.position.addScaledVector(this.velocity, dt);
    if (this.tryGrind(false)) return;

    const h = this.terrain.heightAt(this.position.x, this.position.z);
    const gap = this.position.y - h;
    if (gap > 0.12 + speed * 0.004) {
      this.takeoff();
      return;
    }
    this.position.y = h;
    const n2 = this.terrain.normalAt(this.position.x, this.position.z, _n);
    const vn = this.velocity.dot(n2);
    const sp = this.velocity.length();
    this.velocity.addScaledVector(n2, -vn);
    // Pressing into the slope (a kicker transition) keeps speed.
    if (vn < 0 && this.velocity.lengthSq() > 1e-6) this.velocity.setLength(sp);
    this.normal.copy(n2);
  }

  private takeoff(): void {
    this.state = 'air';
    this.airtime = 0;
    this.spin = this.flip = 0;
    this.spinVel = this.flipVel = 0;
    this.takeoffYaw = this.skiYaw;
    this.yawOffset = 0;
    this.switchTakeoff = this.isSwitch;
    this.grabs.clear();
    this.events.takeoff();
  }

  // ---------------------------------------------------------------- air

  private updateAir(dt: number): void {
    const T = SKI_TUNING;
    const it = this.intent;
    this.airtime += dt;

    const spinIn = Math.max(-1, Math.min(1, it.spin));
    const target = -spinIn * T.spinRate; // right = clockwise seen from above
    const sRate = spinIn !== 0 ? 9 : 2.5;
    this.spinVel += (target - this.spinVel) * (1 - Math.exp(-sRate * dt));
    const fRate = it.flip !== 0 ? 8 : 2.5;
    this.flipVel += (it.flip * T.flipRate - this.flipVel) * (1 - Math.exp(-fRate * dt));
    this.spin += this.spinVel * dt;
    this.flip += this.flipVel * dt;
    this.yawOffset *= Math.exp(-10 * dt);

    this.currentGrab = it.grab;
    if (it.grab) this.grabs.set(it.grab, (this.grabs.get(it.grab) ?? 0) + dt);

    this.velocity.y -= T.gravity * dt;
    const s = this.velocity.length();
    if (s > 0) this.velocity.multiplyScalar(Math.max(0, s - T.airDrag * s * s * dt) / s);
    this.position.addScaledVector(this.velocity, dt);
    this.lean *= Math.exp(-3 * dt);
    this.carveEffort = 0;

    if (this.tryGrind(true)) return;

    const h = this.terrain.heightAt(this.position.x, this.position.z);
    if (this.position.y <= h) {
      this.position.y = h;
      this.land();
    }
  }

  get visualYaw(): number {
    return this.takeoffYaw + this.spin + this.yawOffset;
  }

  private airReport(): AirReport {
    return {
      spin: this.spin,
      flip: this.flip,
      grabs: new Map(this.grabs),
      airtime: this.airtime,
      switchTakeoff: this.switchTakeoff,
    };
  }

  private land(): void {
    const T = SKI_TUNING;
    const n = this.terrain.normalAt(this.position.x, this.position.z, this.normal);
    const air = this.airReport();
    const travelYaw = yawOf(this.velocity);
    const d = wrapAngle(this.visualYaw - travelYaw);
    const landedSwitch = Math.abs(d) > Math.PI / 2;
    const yawErr = landedSwitch ? Math.PI - Math.abs(d) : Math.abs(d);
    const flipErr = Math.abs(wrapAngle(this.flip));
    const impact = Math.max(0, -this.velocity.dot(n));

    if (flipErr > T.landTolerance || yawErr > T.landTolerance || impact > T.maxImpact) {
      const reason = flipErr > T.landTolerance ? 'Over-rotated' : yawErr > T.landTolerance ? 'Landed sideways' : 'Too much impact';
      this.crash(reason, air);
      return;
    }

    const worst = Math.max(flipErr, yawErr) / T.landTolerance;
    const grabbing = this.intent.grab !== null;
    let quality: LandingQuality = 'clean';
    if (worst < 0.3 && impact < 11 && !grabbing) quality = 'perfect';
    else if (worst > 0.65 || impact > 12.5 || grabbing) quality = 'sketchy';

    this.velocity.addScaledVector(n, -this.velocity.dot(n));
    if (quality === 'sketchy') this.velocity.multiplyScalar(0.85);
    this.skiYaw = travelYaw + (landedSwitch ? Math.PI : 0);
    this.spin = this.flip = 0;
    this.yawOffset = 0;
    this.currentGrab = null;
    this.state = 'ground';
    this.events.land({ quality, impact, air, landedSwitch });
  }

  private crash(reason: string, air: AirReport | null): void {
    this.state = 'crashed';
    this.crashTimer = SKI_TUNING.crashTime;
    this.currentGrab = null;
    this.grindFeature = null;
    this.crashSpin.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 10);
    const n = this.terrain.normalAt(this.position.x, this.position.z, this.normal);
    this.velocity.addScaledVector(n, -this.velocity.dot(n)).multiplyScalar(0.6);
    this.events.crash(reason, air);
  }

  private updateCrashed(dt: number): void {
    this.crashTimer -= dt;
    const n = this.terrain.normalAt(this.position.x, this.position.z, this.normal);
    this.velocity.addScaledVector(UP, -SKI_TUNING.gravity * dt);
    this.velocity.addScaledVector(n, -this.velocity.dot(n));
    this.velocity.multiplyScalar(Math.exp(-2.2 * dt));
    this.position.addScaledVector(this.velocity, dt);
    this.position.y = Math.max(this.position.y, this.terrain.heightAt(this.position.x, this.position.z));
    this.crashSpin.multiplyScalar(Math.exp(-1.5 * dt));
    if (this.crashTimer <= 0) {
      const r = this.terrain.respawnNear(this.position);
      this.place(r.position, r.heading, 4);
      this.events.respawn();
    }
  }

  // -------------------------------------------------------------- grind

  private tryGrind(fromAir: boolean): boolean {
    if (this.grindCooldown > 0) return false;
    for (const f of this.terrain.grindFeatures) {
      const dir = _a.subVectors(f.end, f.start);
      const len = dir.length();
      dir.divideScalar(len);
      const rel = _b.subVectors(this.position, f.start);
      const t = rel.dot(dir) / len;
      if (t < 0.02 || t > 0.94) continue;
      const closest = _n.copy(f.start).addScaledVector(dir, t * len);
      const dx = this.position.x - closest.x;
      const dz = this.position.z - closest.z;
      const dy = this.position.y - closest.y;
      if (Math.hypot(dx, dz) > f.width / 2 + 0.45) continue;
      if (dy < -0.55 || dy > 1.0) continue;
      if (fromAir && this.velocity.y > 1.5 && dy < 0) continue;
      const along = this.velocity.dot(dir);
      if (Math.abs(along) < 3) continue;
      const hv = Math.hypot(this.velocity.x, this.velocity.z);
      const hdir = Math.hypot(dir.x, dir.z);
      const cos = Math.abs(this.velocity.x * dir.x + this.velocity.z * dir.z) / (hv * hdir + 1e-6);
      if (cos < Math.cos(THREE.MathUtils.degToRad(50))) continue;

      const airBefore = fromAir && this.airtime > 0.2 ? this.airReport() : null;
      this.grindDir.copy(dir).multiplyScalar(Math.sign(along));
      this.grindSpeed = Math.abs(along);
      this.position.copy(closest);
      const railYaw = yawOf(this.grindDir);
      const facing = fromAir ? this.visualYaw : this.skiYaw;
      const rel90 = Math.round(wrapAngle(facing - railYaw) / (Math.PI / 2));
      this.grindStyle = rel90 === 0 ? '50-50' : Math.abs(rel90) === 2 ? 'Switch 50-50' : 'Slide';
      this.grindYaw = railYaw + (rel90 * Math.PI) / 2;
      this.grindFeature = f;
      this.state = 'grind';
      this.balance = (Math.random() - 0.5) * 0.2;
      this.balanceVel = 0;
      this.grindTime = 0;
      this.grindDistance = 0;
      this.spin = this.flip = 0;
      this.currentGrab = null;
      this.velocity.copy(this.grindDir).multiplyScalar(this.grindSpeed);
      this.events.grindStart(f, this.grindStyle, airBefore);
      return true;
    }
    return false;
  }

  private updateGrind(dt: number): void {
    const T = SKI_TUNING;
    const f = this.grindFeature!;
    const it = this.intent;
    this.grindTime += dt;

    const accel = -T.gravity * this.grindDir.y - 0.07 * T.gravity - T.drag * this.grindSpeed * this.grindSpeed;
    this.grindSpeed = Math.max(0, this.grindSpeed + accel * dt);

    // Balance: an unstable pendulum the player keeps centred.
    const instability = f.kind === 'rail' ? 2.4 : 1.4;
    this.balanceVel += (this.balance * instability + (Math.random() - 0.5) * 3) * dt;
    this.balanceVel += (it.spin + it.steer) * 3.2 * dt;
    this.balanceVel *= Math.exp(-1.5 * dt);
    this.balance += this.balanceVel * dt;

    const step = this.grindSpeed * dt;
    this.position.addScaledVector(this.grindDir, step);
    this.grindDistance += step;
    this.velocity.copy(this.grindDir).multiplyScalar(this.grindSpeed);

    const dir = _a.subVectors(f.end, f.start);
    const len = dir.length();
    const t = _b.subVectors(this.position, f.start).dot(dir) / (len * len);

    const bailed = Math.abs(this.balance) > 1;
    if (bailed || t > 1 || t < 0 || it.jump || this.grindSpeed < 0.5) {
      const side = _n.crossVectors(UP, this.grindDir).normalize();
      if (bailed) this.velocity.addScaledVector(side, -Math.sign(this.balance) * 2.5);
      if (it.jump) this.velocity.addScaledVector(UP, T.ollie);
      else this.velocity.addScaledVector(UP, 0.8);
      this.position.y += 0.05;
      const report: GrindReport = {
        feature: f,
        style: this.grindStyle,
        time: this.grindTime,
        distance: this.grindDistance,
        bailed,
      };
      this.grindFeature = null;
      this.grindCooldown = 0.35;
      // Leave the rail facing forward (or switch); a slide swings back round.
      const railYaw = yawOf(this.grindDir);
      const aligned = this.grindStyle === 'Switch 50-50' ? railYaw + Math.PI : railYaw;
      this.takeoff();
      this.takeoffYaw = aligned;
      this.yawOffset = wrapAngle(this.grindYaw - aligned);
      this.skiYaw = aligned;
      this.switchTakeoff = this.grindStyle === 'Switch 50-50';
      this.events.grindEnd(report);
    }
  }

  // --------------------------------------------------------- orientation

  private updateOrientation(): void {
    let yaw: number;
    let up: THREE.Vector3;
    let pitch = 0;
    switch (this.state) {
      case 'ground':
        yaw = this.skiYaw;
        up = this.normal;
        break;
      case 'grind':
        yaw = this.grindYaw;
        up = UP;
        pitch = Math.asin(THREE.MathUtils.clamp(-this.grindDir.y, -1, 1)) * Math.cos(this.grindYaw - yawOf(this.grindDir));
        break;
      case 'air':
        yaw = this.visualYaw;
        up = UP;
        pitch = -this.flip;
        break;
      default:
        return; // crash tumble is integrated in place
    }
    const fwd = _a.set(Math.sin(yaw), 0, Math.cos(yaw));
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    const right = _b.crossVectors(up, fwd).normalize(); // +x local
    const realUp = _n.crossVectors(fwd, right).normalize();
    _m.makeBasis(right, realUp, fwd);
    this.orientation.setFromRotationMatrix(_m);
    if (pitch !== 0) this.orientation.multiply(_q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch));
  }

  /** Integrate the tumbling rotation while crashed (called per frame). */
  tumble(dt: number): void {
    if (this.state !== 'crashed') return;
    const w = this.crashSpin;
    const angle = w.length() * dt;
    if (angle > 0) this.orientation.multiply(_q.setFromAxisAngle(_a.copy(w).normalize(), angle));
  }
}
