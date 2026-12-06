import * as THREE from 'three';
import type { MovementController } from '../../shared/movement/MovementController';
import type { ParkourWorld, Solid } from './ParkourWorld';

export type RunState = 'ground' | 'air' | 'slide' | 'wallrun' | 'climb' | 'hang' | 'mantle' | 'vault' | 'roll' | 'stumble' | 'fallen';

export interface RunIntent {
  /** Desired move direction in world space (length 0..1). */
  move: THREE.Vector3;
  sprint: boolean;
  jump: boolean; // buffered press, consumed by the controller
  slide: boolean; // buffered press
  slideHeld: boolean;
  flip: boolean; // buffered press
}

export interface RunEvents {
  move(name: string, points: number): void;
  hardLanding(drop: number): void;
  fall(reason: string): void;
  land(drop: number): void;
}

export const RUN_TUNING = {
  gravity: 20,
  runSpeed: 5.6,
  sprintSpeed: 8.6,
  groundAccel: 45,
  airAccel: 9,
  jumpSpeed: 7.4,
  coyoteTime: 0.12,
  radius: 0.32,
  footprint: 0.12,
  height: 1.75,
  slideHeight: 0.85,
  stepUp: 0.4,
  slideTime: 0.85,
  wallRunTime: 1.15,
  wallRunGravity: 7,
  climbSpeed: 5.8,
  climbTime: 0.42,
  rollDrop: 4.5,
  deadlyDrop: 13,
};

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();

interface WallHit {
  solid: Solid;
  normal: THREE.Vector3;
  dist: number;
}

/**
 * Freerunning movement against box geometry: running, sprinting, jumping,
 * sliding, vaulting, wall runs, wall jumps, wall climbs, ledge grabs,
 * climbing up, rolls and slipping off edges. Floor support uses a narrow
 * footprint under the centre, so standing past an edge makes you slip off.
 */
export class ParkourController implements MovementController {
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  readonly travelDirection = new THREE.Vector3(0, 0, 1);
  state: RunState = 'ground';
  intent: RunIntent = { move: new THREE.Vector3(), sprint: false, jump: false, slide: false, slideHeld: false, flip: false };
  /** Body facing (yaw, radians). */
  yaw = 0;
  /** Seconds in the current state. */
  stateTime = 0;
  /** Wall-run side relative to the facing: +1 wall on the left, -1 right. */
  wallSide = 0;
  readonly wallNormal = new THREE.Vector3();
  /** Flip rotation in progress (radians), 0 when not flipping. */
  flipAngle = 0;
  flipping = false;
  /** Distance travelled on foot, drives the run cycle. */
  stride = 0;
  readonly ledgePoint = new THREE.Vector3();

  private coyote = 0;
  private airPeak = 0;
  private takeoffPos = new THREE.Vector3();
  private takeoffSolid: Solid | null = null;
  private support: Solid | null = null;
  private wallCooldown = 0;
  private lastWall: Solid | null = null;
  private climbUsed = false;
  private rollBuffer = 0;
  private moveFrom = new THREE.Vector3();
  private moveTo = new THREE.Vector3();
  private moveDur = 0;
  private moveArc = 0;
  private afterMoveVel = new THREE.Vector3();
  private grabCooldown = 0;

  constructor(private world: ParkourWorld, private events: RunEvents) {}

  get grounded(): boolean {
    return this.state === 'ground' || this.state === 'slide' || this.state === 'roll' || this.state === 'stumble';
  }

  get speed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  get height(): number {
    return this.state === 'slide' || this.state === 'roll' ? RUN_TUNING.slideHeight : RUN_TUNING.height;
  }

  reset(): void {
    this.spawn(this.world.checkpoints[0].position, this.world.checkpoints[0].yaw);
  }

  spawn(p: THREE.Vector3, yaw: number): void {
    this.position.copy(p);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.travelDirection.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.setState('ground');
    this.flipping = false;
    this.flipAngle = 0;
    this.climbUsed = false;
  }

  private setState(s: RunState): void {
    this.state = s;
    this.stateTime = 0;
  }

  fixedUpdate(dt: number): void {
    const T = RUN_TUNING;
    this.stateTime += dt;
    this.wallCooldown = Math.max(0, this.wallCooldown - dt);
    this.grabCooldown = Math.max(0, this.grabCooldown - dt);
    this.rollBuffer = this.intent.slide ? 0.35 : Math.max(0, this.rollBuffer - dt);

    switch (this.state) {
      case 'ground':
        this.updateGround(dt);
        break;
      case 'slide':
        this.updateSlide(dt);
        break;
      case 'air':
        this.updateAir(dt);
        break;
      case 'wallrun':
        this.updateWallRun(dt);
        break;
      case 'climb':
        this.updateClimb(dt);
        break;
      case 'hang':
        this.updateHang(dt);
        break;
      case 'mantle':
      case 'vault':
        this.updateScripted(dt);
        break;
      case 'roll':
      case 'stumble':
        this.updateRecover(dt);
        break;
      case 'fallen':
        this.velocity.y -= T.gravity * dt;
        this.position.addScaledVector(this.velocity, dt);
        break;
    }

    if (this.state !== 'fallen' && this.position.y < this.world.killY) {
      this.setState('fallen');
      this.events.fall('Slipped off the roof');
    }
    this.intent.jump = this.intent.slide = this.intent.flip = false;
    const h = _v.set(this.velocity.x, 0, this.velocity.z);
    if (h.lengthSq() > 0.5) this.travelDirection.lerp(h.normalize(), Math.min(1, dt * 6)).normalize();
  }

  // ------------------------------------------------------------- ground

  private accelerate(dt: number, maxSpeed: number, accel: number): void {
    const m = this.intent.move;
    const tx = m.x * maxSpeed;
    const tz = m.z * maxSpeed;
    const dx = tx - this.velocity.x;
    const dz = tz - this.velocity.z;
    const d = Math.hypot(dx, dz);
    const step = accel * dt;
    if (d <= step) {
      this.velocity.x = tx;
      this.velocity.z = tz;
    } else {
      this.velocity.x += (dx / d) * step;
      this.velocity.z += (dz / d) * step;
    }
  }

  private faceVelocity(dt: number, rate = 14): void {
    if (this.speed < 0.3) return;
    const target = Math.atan2(this.velocity.x, this.velocity.z);
    let d = target - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, rate * dt);
  }

  private updateGround(dt: number): void {
    const T = RUN_TUNING;
    const it = this.intent;
    this.climbUsed = false;
    this.flipping = false;
    this.accelerate(dt, it.sprint ? T.sprintSpeed : T.runSpeed, T.groundAccel);
    this.faceVelocity(dt);
    this.stride += this.speed * dt;

    if (it.slide && this.speed > 4) {
      const boost = Math.min(this.speed * 1.2, T.sprintSpeed * 1.15);
      this.velocity.setY(0).setLength(boost);
      this.setState('slide');
      this.events.move('Slide', 50);
      return;
    }
    if (this.intent.move.lengthSq() > 0.1 && this.tryVault()) return;
    if (it.jump) {
      this.jump();
      return;
    }
    this.velocity.y = 0;
    this.moveAndCollide(dt);
    if (!this.findSupport(0.25)) this.leaveGround(false);
  }

  private jump(): void {
    this.velocity.y = RUN_TUNING.jumpSpeed;
    this.leaveGround(true);
  }

  private leaveGround(jumped: boolean): void {
    this.coyote = jumped ? 0 : RUN_TUNING.coyoteTime;
    this.airPeak = this.position.y;
    this.takeoffPos.copy(this.position);
    this.takeoffSolid = this.support;
    this.setState('air');
  }

  // -------------------------------------------------------------- slide

  private updateSlide(dt: number): void {
    const T = RUN_TUNING;
    const s = this.speed;
    const ns = Math.max(0, s - 5 * dt);
    if (s > 0) {
      this.velocity.x *= ns / s;
      this.velocity.z *= ns / s;
    }
    this.stride += s * dt;
    if (this.intent.jump && !this.blockedAbove(T.height)) {
      this.events.move('Slide Jump', 60);
      this.jump();
      return;
    }
    this.velocity.y = 0;
    this.moveAndCollide(dt);
    if (!this.findSupport(0.25)) {
      this.leaveGround(false);
      return;
    }
    const done = this.stateTime > T.slideTime && !this.intent.slideHeld;
    if ((done || ns < 2) && !this.blockedAbove(T.height)) this.setState('ground');
  }

  // ---------------------------------------------------------------- air

  private updateAir(dt: number): void {
    const T = RUN_TUNING;
    const it = this.intent;
    this.coyote -= dt;
    if (it.jump && this.coyote > 0) {
      this.jump();
      return;
    }
    if (it.flip && !this.flipping && this.stateTime < 0.6) {
      this.flipping = true;
      this.flipAngle = 0;
    }
    if (this.flipping) this.flipAngle += dt * 10.5;

    // Air control: steer, but never speed up past the takeoff speed.
    const before = this.speed;
    this.accelerate(dt, Math.max(T.runSpeed, before), T.airAccel);
    if (this.speed > before && before > T.runSpeed) {
      const k = before / this.speed;
      this.velocity.x *= k;
      this.velocity.z *= k;
    }
    this.faceVelocity(dt, 4);
    this.velocity.y -= T.gravity * dt;
    this.moveAndCollide(dt);
    this.airPeak = Math.max(this.airPeak, this.position.y);

    if (this.state !== 'air') return;
    if (this.velocity.y <= 0 && this.findSupport(0)) {
      this.land();
      return;
    }
    if (!this.flipping && this.tryLedgeGrab()) return;
    if (!this.flipping && this.tryWallRun()) return;
    if (!this.flipping && this.tryWallClimb()) return;
    if (it.jump) this.tryWallJump();
  }

  private land(): void {
    const T = RUN_TUNING;
    const drop = this.airPeak - this.position.y;
    const flipOk = !this.flipping || this.flipAngle > Math.PI * 1.65;
    if (this.flipping && flipOk) this.events.move('Flip', 250);
    this.flipping = false;
    this.flipAngle = 0;
    this.velocity.y = 0;

    const gap = Math.hypot(this.position.x - this.takeoffPos.x, this.position.z - this.takeoffPos.z);
    if (this.support && this.takeoffSolid && this.support !== this.takeoffSolid && gap > 2.5) {
      this.events.move('Gap Jump', Math.round(gap * 30));
    }
    if (this.support && this.nearEdge(this.support) && drop > 0.5) this.events.move('Precision', 120);

    if (drop > T.deadlyDrop) {
      this.setState('fallen');
      this.events.fall('Dropped too far');
      return;
    }
    if (!flipOk) {
      this.stumble(drop);
      return;
    }
    if (drop > T.rollDrop) {
      if (this.rollBuffer > 0 || this.intent.slideHeld) {
        this.setState('roll');
        this.events.move('Roll', 150);
        this.events.land(drop);
        return;
      }
      this.stumble(drop);
      return;
    }
    this.events.land(drop);
    this.setState('ground');
  }

  private stumble(drop: number): void {
    this.velocity.x *= 0.25;
    this.velocity.z *= 0.25;
    this.setState('stumble');
    this.events.hardLanding(drop);
  }

  private nearEdge(s: Solid): boolean {
    const m = 0.45;
    const p = this.position;
    return p.x - s.min.x < m || s.max.x - p.x < m || p.z - s.min.z < m || s.max.z - p.z < m;
  }

  private updateRecover(dt: number): void {
    const dur = this.state === 'roll' ? 0.55 : 0.5;
    if (this.state === 'roll') {
      // Keep momentum through the roll.
      this.stride += this.speed * dt;
    } else {
      this.velocity.x *= Math.exp(-6 * dt);
      this.velocity.z *= Math.exp(-6 * dt);
    }
    this.velocity.y = 0;
    this.moveAndCollide(dt);
    if (!this.findSupport(0.25)) {
      this.leaveGround(false);
      return;
    }
    if (this.stateTime > dur && !this.blockedAbove(RUN_TUNING.height)) this.setState('ground');
  }

  // ------------------------------------------------------------ wall run

  private tryWallRun(): boolean {
    const T = RUN_TUNING;
    if (this.wallCooldown > 0 || this.speed < 4.5 || this.velocity.y < -6) return false;
    if (this.intent.move.lengthSq() < 0.1) return false;
    const fwd = _v.set(this.velocity.x, 0, this.velocity.z).normalize();
    const left = new THREE.Vector3(fwd.z, 0, -fwd.x); // facing +z, left is +x
    for (const side of [1, -1]) {
      const dir = left.clone().multiplyScalar(side);
      const hit = this.probeWall(dir, T.radius + 0.8, 0.6, 1.6);
      if (!hit || hit.solid === this.lastWall) continue;
      if (hit.solid.max.y < this.position.y + 1.6) continue;
      // Run along the wall, keeping speed.
      const n = hit.normal;
      const tangent = fwd.clone().addScaledVector(n, -fwd.dot(n)).normalize();
      const sp = Math.max(this.speed, 6.5);
      this.velocity.set(tangent.x * sp, Math.max(this.velocity.y, 2.6), tangent.z * sp);
      this.wallNormal.copy(n);
      // Hug the wall.
      this.position.addScaledVector(n, -(hit.dist - T.radius - 0.05));
      this.wallSide = side;
      this.lastWall = hit.solid;
      this.setState('wallrun');
      return true;
    }
    return false;
  }

  private updateWallRun(dt: number): void {
    const T = RUN_TUNING;
    this.velocity.y -= T.wallRunGravity * dt;
    this.velocity.addScaledVector(this.wallNormal, -1.5 * dt); // stick
    this.faceVelocity(dt, 10);
    this.stride += this.speed * dt * 1.2;
    this.moveAndCollide(dt);
    if (this.state !== 'wallrun') return;
    if (this.intent.jump) {
      const sp = this.speed;
      const t = _v.set(this.velocity.x, 0, this.velocity.z).normalize();
      this.velocity.set(t.x * sp * 0.85 + this.wallNormal.x * 5.5, T.jumpSpeed * 0.95, t.z * sp * 0.85 + this.wallNormal.z * 5.5);
      this.events.move('Wall Run', Math.round(80 + this.stateTime * 200));
      this.events.move('Wall Jump', 150);
      this.wallCooldown = 0.25;
      this.leaveGround(true);
      this.takeoffSolid = this.lastWall;
      return;
    }
    const still = this.probeWall(this.wallNormal.clone().negate(), RUN_TUNING.radius + 0.5, 0.6, 1.6);
    if (!still || this.stateTime > T.wallRunTime || this.velocity.y < -7) {
      this.events.move('Wall Run', Math.round(80 + this.stateTime * 200));
      this.wallCooldown = 0.3;
      this.velocity.addScaledVector(this.wallNormal, 2);
      const keep = this.lastWall;
      this.leaveGround(false);
      this.coyote = 0.15; // a late jump still kicks off the wall
      this.takeoffSolid = keep;
      return;
    }
    if (this.velocity.y <= 0 && this.findSupport(0)) this.land();
  }

  private tryWallJump(): void {
    // Kick off a wall you are touching (or ran up).
    const fwd = _v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const hit = this.probeWall(fwd, RUN_TUNING.radius + 0.35, 0.4, 1.5);
    if (!hit || this.wallCooldown > 0) return;
    this.velocity.set(hit.normal.x * 6.5, RUN_TUNING.jumpSpeed, hit.normal.z * 6.5);
    this.yaw = Math.atan2(hit.normal.x, hit.normal.z);
    this.wallCooldown = 0.25;
    this.lastWall = hit.solid;
    this.events.move('Wall Jump', 150);
    this.leaveGround(true);
  }

  // ---------------------------------------------------------- wall climb

  private tryWallClimb(): boolean {
    if (this.climbUsed || this.velocity.y < -2.5) return false;
    const m = this.intent.move;
    if (m.lengthSq() < 0.1) return false;
    const dir = _v.copy(m).setY(0).normalize();
    const hit = this.probeWall(dir, RUN_TUNING.radius + 0.3, 0.3, 1.6);
    if (!hit || dir.dot(hit.normal) > -0.7) return false;
    if (hit.solid.max.y < this.position.y + 1.2) return false;
    this.climbUsed = true;
    this.wallNormal.copy(hit.normal);
    this.yaw = Math.atan2(-hit.normal.x, -hit.normal.z);
    this.velocity.set(0, RUN_TUNING.climbSpeed, 0);
    this.setState('climb');
    return true;
  }

  private updateClimb(dt: number): void {
    this.velocity.set(-this.wallNormal.x * 0.5, this.velocity.y - 6 * dt, -this.wallNormal.z * 0.5);
    this.stride += 6 * dt;
    this.moveAndCollide(dt);
    if (this.state !== 'climb') return;
    if (this.tryLedgeGrab(true)) return;
    if (this.intent.jump && this.stateTime > 0.1) {
      this.tryWallJump();
      if (this.state !== 'climb') return;
    }
    if (this.stateTime > RUN_TUNING.climbTime) {
      this.events.move('Wall Climb', 60);
      this.leaveGround(false);
      this.coyote = 0;
    }
  }

  // --------------------------------------------------------- ledge grab

  private tryLedgeGrab(force = false): boolean {
    if (this.grabCooldown > 0 || (!force && this.velocity.y > 2.5)) return false;
    const fwd = force ? this.wallNormal.clone().negate() : new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const hit = this.probeWall(fwd, RUN_TUNING.radius + 0.45, 0.9, 1.9);
    if (!hit) return false;
    const top = hit.solid.max.y;
    const rel = top - this.position.y;
    if (rel < 0.6 || rel > 2.3) return false;
    // Ledge point on the edge, and room to stand on top.
    const n = hit.normal;
    const edge = this.position.clone().addScaledVector(n.clone().negate(), hit.dist);
    edge.y = top;
    const standPoint = edge.clone().addScaledVector(n, -0.5);
    if (this.boxBlocked(standPoint, top + 0.05, top + RUN_TUNING.height)) return false;
    this.wallNormal.copy(n);
    this.ledgePoint.copy(edge);
    this.yaw = Math.atan2(-n.x, -n.z);
    this.velocity.set(0, 0, 0);
    if (rel < 1.0) {
      this.startMantle();
      return true;
    }
    this.position.set(edge.x + n.x * RUN_TUNING.radius, top - 1.95, edge.z + n.z * RUN_TUNING.radius);
    this.setState('hang');
    this.events.move('Ledge Grab', 40);
    return true;
  }

  private updateHang(dt: number): void {
    const it = this.intent;
    // Shimmy along the ledge.
    const tangent = new THREE.Vector3(-this.wallNormal.z, 0, this.wallNormal.x);
    const along = it.move.dot(tangent);
    if (Math.abs(along) > 0.3) {
      const next = this.position.clone().addScaledVector(tangent, along * 1.6 * dt);
      const probe = next.clone().addScaledVector(this.wallNormal, -(RUN_TUNING.radius + 0.2));
      if (this.solidAt(probe.x, this.ledgePoint.y - 0.05, probe.z)) {
        this.position.copy(next);
        this.ledgePoint.addScaledVector(tangent, along * 1.6 * dt);
      }
    }
    const intoWall = it.move.dot(this.wallNormal) < -0.5;
    if (it.jump || (intoWall && this.stateTime > 0.25)) {
      this.startMantle();
    } else if (it.slide || it.move.dot(this.wallNormal) > 0.6) {
      this.grabCooldown = 0.4;
      this.velocity.copy(this.wallNormal).multiplyScalar(1.5);
      this.leaveGround(false);
      this.coyote = 0;
    }
  }

  private startMantle(): void {
    this.moveFrom.copy(this.position);
    this.moveTo.copy(this.ledgePoint).addScaledVector(this.wallNormal, -0.55);
    this.moveDur = 0.45;
    this.moveArc = 0.15;
    this.afterMoveVel.copy(this.wallNormal).multiplyScalar(-2);
    this.setState('mantle');
    this.events.move('Climb Up', 80);
  }

  // -------------------------------------------------------------- vault

  private tryVault(): boolean {
    const fwd = this.speed > 1.5 ? new THREE.Vector3(this.velocity.x, 0, this.velocity.z).normalize() : this.intent.move.clone().setY(0).normalize();
    const hit = this.probeWall(fwd, RUN_TUNING.radius + 0.25 + Math.min(this.speed, 9) * 0.04, 0.3, 0.6);
    if (!hit) return false;
    const s = hit.solid;
    const h = s.max.y - this.position.y;
    if (h < 0.45 || h > 1.35 || fwd.dot(hit.normal) > -0.6) return false;
    if (this.boxBlocked(this.position.clone().addScaledVector(fwd, hit.dist + 0.3), s.max.y + 0.05, s.max.y + 1.2)) return false;
    // Thickness along the run direction: thin obstacles are vaulted over,
    // thick ones are climbed onto.
    const axisX = Math.abs(hit.normal.x) > 0.5;
    const depth = axisX ? s.max.x - s.min.x : s.max.z - s.min.z;
    const speed = this.speed;
    this.moveFrom.copy(this.position);
    if (depth < 2.2) {
      const out = this.position.clone().addScaledVector(fwd, hit.dist + depth + RUN_TUNING.radius + 0.35);
      if (this.boxBlocked(out, this.position.y + 0.05, this.position.y + RUN_TUNING.height - 0.1)) return false;
      this.moveTo.copy(out);
      this.moveDur = 0.32 + depth * 0.06;
      this.moveArc = h + 0.25;
      this.afterMoveVel.copy(fwd).multiplyScalar(Math.max(speed, 5));
      this.setState('vault');
      this.events.move(speed > 7.5 ? 'Kong Vault' : 'Speed Vault', speed > 7.5 ? 160 : 110);
    } else {
      this.moveTo.copy(this.position).addScaledVector(fwd, hit.dist + 0.6).setY(s.max.y);
      this.moveDur = 0.3;
      this.moveArc = 0.1;
      this.afterMoveVel.copy(fwd).multiplyScalar(speed * 0.8);
      this.setState('vault');
      this.events.move('Step Vault', 60);
    }
    return true;
  }

  private updateScripted(_dt: number): void {
    const t = Math.min(1, this.stateTime / this.moveDur);
    const e = t * t * (3 - 2 * t);
    this.position.lerpVectors(this.moveFrom, this.moveTo, e);
    const baseY = this.moveFrom.y + (this.moveTo.y - this.moveFrom.y) * (this.state === 'mantle' ? Math.sqrt(t) : e);
    this.position.y = baseY + Math.sin(t * Math.PI) * this.moveArc;
    this.velocity.set(0, 0, 0);
    if (t >= 1) {
      this.velocity.copy(this.afterMoveVel);
      this.support = null;
      if (this.findSupport(0.3)) this.setState('ground');
      else this.leaveGround(false);
    }
  }

  // ---------------------------------------------------------- collision

  private moveAndCollide(dt: number): void {
    const T = RUN_TUNING;
    const p = this.position;
    const h = this.height;
    const stepUp = this.grounded ? T.stepUp : 0.05;
    for (const axis of ['x', 'z'] as const) {
      p[axis] += this.velocity[axis] * dt;
      for (const s of this.world.solids) {
        if (s.max.y <= p.y + stepUp || s.min.y >= p.y + h) continue;
        if (p.x + T.radius <= s.min.x || p.x - T.radius >= s.max.x) continue;
        if (p.z + T.radius <= s.min.z || p.z - T.radius >= s.max.z) continue;
        const v = this.velocity[axis];
        if (v > 0) p[axis] = s.min[axis] - T.radius - 1e-4;
        else if (v < 0) p[axis] = s.max[axis] + T.radius + 1e-4;
        else {
          // Not moving on this axis: push out the shortest way.
          const a = s.min[axis] - T.radius - p[axis];
          const b = s.max[axis] + T.radius - p[axis];
          p[axis] += Math.abs(a) < Math.abs(b) ? a - 1e-4 : b + 1e-4;
        }
        this.velocity[axis] = 0;
      }
    }
    const oldY = p.y;
    p.y += this.velocity.y * dt;
    if (this.velocity.y > 0) {
      for (const s of this.world.solids) {
        if (p.x + T.radius <= s.min.x || p.x - T.radius >= s.max.x) continue;
        if (p.z + T.radius <= s.min.z || p.z - T.radius >= s.max.z) continue;
        if (s.min.y >= oldY + h - 1e-3 && s.min.y < p.y + h) {
          p.y = s.min.y - h;
          this.velocity.y = 0;
        }
      }
    }
  }

  /**
   * Snap onto the highest surface under the narrow footprint within
   * `snap` metres below (and a step above). Returns false when unsupported.
   */
  private findSupport(snap: number): boolean {
    const T = RUN_TUNING;
    const p = this.position;
    let best: Solid | null = null;
    for (const s of this.world.solids) {
      if (p.x + T.footprint <= s.min.x || p.x - T.footprint >= s.max.x) continue;
      if (p.z + T.footprint <= s.min.z || p.z - T.footprint >= s.max.z) continue;
      if (s.max.y > p.y + T.stepUp || s.max.y < p.y - snap - 1e-3) continue;
      if (!best || s.max.y > best.max.y) best = s;
    }
    this.support = best;
    if (!best) return false;
    p.y = best.max.y;
    return true;
  }

  private solidAt(x: number, y: number, z: number): Solid | null {
    for (const s of this.world.solids) {
      if (x > s.min.x && x < s.max.x && y > s.min.y && y < s.max.y && z > s.min.z && z < s.max.z) return s;
    }
    return null;
  }

  /** Is the player-sized column at p between y0..y1 occupied? */
  private boxBlocked(p: THREE.Vector3, y0: number, y1: number): boolean {
    const r = RUN_TUNING.radius;
    for (const s of this.world.solids) {
      if (p.x + r <= s.min.x || p.x - r >= s.max.x) continue;
      if (p.z + r <= s.min.z || p.z - r >= s.max.z) continue;
      if (s.max.y <= y0 || s.min.y >= y1) continue;
      return true;
    }
    return false;
  }

  private blockedAbove(h: number): boolean {
    return this.boxBlocked(this.position, this.position.y + 0.1, this.position.y + h);
  }

  /** Horizontal ray from the body at heights y+lo..y+hi against box sides. */
  private probeWall(dir: THREE.Vector3, maxDist: number, lo: number, hi: number): WallHit | null {
    const p = this.position;
    let best: WallHit | null = null;
    for (const s of this.world.solids) {
      if (s.max.y <= p.y + lo || s.min.y >= p.y + hi) continue;
      // 2D slab test in x/z.
      let tmin = 0;
      let tmax = maxDist;
      let nx = 0;
      let nz = 0;
      let ok = true;
      for (const axis of ['x', 'z'] as const) {
        const o = p[axis];
        const d = dir[axis];
        if (Math.abs(d) < 1e-6) {
          if (o <= s.min[axis] || o >= s.max[axis]) ok = false;
          continue;
        }
        let t1 = (s.min[axis] - o) / d;
        let t2 = (s.max[axis] - o) / d;
        let sign = -1;
        if (t1 > t2) {
          [t1, t2] = [t2, t1];
          sign = 1;
        }
        if (t1 > tmin) {
          tmin = t1;
          nx = axis === 'x' ? sign : 0;
          nz = axis === 'z' ? sign : 0;
        }
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) ok = false;
      }
      if (!ok || (nx === 0 && nz === 0)) continue;
      if (!best || tmin < best.dist) best = { solid: s, normal: new THREE.Vector3(nx, 0, nz), dist: tmin };
    }
    return best;
  }

  /** Height of the support under the player (for the camera). */
  floorBelow(x: number, z: number, fromY: number): number {
    let best = -Infinity;
    for (const s of this.world.solids) {
      if (x < s.min.x || x > s.max.x || z < s.min.z || z > s.max.z) continue;
      if (s.max.y <= fromY + 0.5 && s.max.y > best) best = s.max.y;
    }
    return best;
  }

  get up(): THREE.Vector3 {
    return UP;
  }
}
