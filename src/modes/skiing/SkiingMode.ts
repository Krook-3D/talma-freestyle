import * as THREE from 'three';
import type { GameContext, GameMode } from '../../core/GameMode';
import { ChaseCamera } from '../../shared/camera/ChaseCamera';
import { ParticleBurst } from '../../shared/effects/ParticleBurst';
import { SnowFall } from '../../shared/effects/SnowFall';
import { ComboScorer, type ComboResult } from '../../shared/scoring/ComboScorer';
import { SKI_BINDINGS, SKI_HELP_HTML } from './skiControls';
import { GRAB_TYPES, SkiingController, type GrabType, type SkiEvents } from './SkiingController';
import { SkierModel } from './SkierModel';
import type { SkiTerrain } from './SkiTerrain';
import { SkiTrickSystem, liveAirLabel, liveGrindLabel } from './SkiTrickSystem';

const CRASH_PENALTY = 250;

/**
 * Freestyle Skiing: wires a SkiTerrain, the SkiingController, trick and
 * combo scoring, the skier model, camera, effects and HUD into one run.
 */
export class SkiingMode implements GameMode {
  readonly id = 'skiing';
  readonly title = 'Freestyle Skiing';
  private ctx!: GameContext;
  private controller!: SkiingController;
  private model = new SkierModel();
  private camera!: ChaseCamera;
  private combo = new ComboScorer(1.5);
  private tricks = new SkiTrickSystem(this.combo);
  private snow = new SnowFall();
  private spray = new ParticleBurst(1800, 0xffffff, 0.2);
  private runTime = 0;
  private topSpeed = 0;
  private crashes = 0;
  private finished = false;
  private started = false;
  private countdown = 0;
  private jumpBuffer = 0;
  private elapsed = 0;
  private sprayAcc = 0;
  private live = '';

  constructor(private terrainFactory: () => SkiTerrain) {}

  private terrain!: SkiTerrain;

  enter(ctx: GameContext): void {
    this.ctx = ctx;
    ctx.input.setBindings(SKI_BINDINGS);
    this.terrain = this.terrainFactory();
    this.terrain.build(ctx.scene, ctx.renderer);
    this.controller = new SkiingController(this.terrain, this.events());
    this.camera = new ChaseCamera(ctx.camera);
    this.camera.groundHeight = (x, z) => this.terrain.heightAt(x, z);
    ctx.scene.add(this.model.rig, this.snow.points, this.spray.points);
    ctx.hud.setHelp(SKI_HELP_HTML);
    ctx.hud.show(true);
    this.combo.onBank = (r) => this.onBank(r);
    this.combo.onLose = () => ctx.hud.flash('Combo lost', 'bad', 1.0);
    this.restart();
    ctx.hud.toggleHelp(true);
  }

  private restart(): void {
    this.controller.reset();
    this.combo.reset();
    this.runTime = 0;
    this.topSpeed = 0;
    this.crashes = 0;
    this.finished = false;
    this.started = false;
    this.countdown = 2.2;
    this.ctx.hud.hideOverlay();
    this.camera.snap(this.controller);
    this.model.snap();
    this.syncModel(0);
    this.ctx.hud.flash('Ready', 'info', 0.8);
  }

  private events(): SkiEvents {
    return {
      takeoff: () => {},
      land: (r) => {
        const { trick, quality } = this.tricks.onLanding(r);
        this.ctx.audio.thump(Math.min(1, r.impact / 12));
        this.model.absorb(r.impact);
        this.camera.addShake(Math.min(0.25, r.impact / 50));
        this.puff(r.impact);
        if (trick) {
          const label = quality === 'perfect' ? 'Perfect landing!' : quality === 'sketchy' ? 'Sketchy...' : 'Clean';
          this.ctx.hud.flash(`${trick.name}  +${trick.points}  ·  ${label}`, quality === 'sketchy' ? 'info' : quality === 'perfect' ? 'great' : 'good');
          if (quality !== 'sketchy') this.ctx.audio.chime(true);
        }
      },
      crash: (reason) => {
        this.crashes++;
        this.tricks.onCrash();
        this.combo.score = Math.max(0, this.combo.score - CRASH_PENALTY);
        this.ctx.hud.flash(`CRASH · ${reason}  -${CRASH_PENALTY}`, 'bad', 1.8);
        this.ctx.audio.thump(1);
        this.ctx.audio.chime(false);
        this.camera.addShake(0.5);
        this.camera.frozen = true;
        this.puff(14);
      },
      respawn: () => {
        this.model.snap();
        this.camera.frozen = false;
        this.camera.snap(this.controller);
      },
      grindStart: (feature, style, airBefore) => {
        const t = this.tricks.onGrindStart(airBefore);
        this.combo.hold();
        if (t) this.ctx.hud.flash(`${t.name} on`, 'good', 0.9);
        void feature;
        void style;
      },
      grindEnd: (r) => {
        const t = this.tricks.onGrindEnd(r);
        if (t) this.ctx.hud.flash(`${t.name}  +${t.points}`, 'good');
        else this.ctx.hud.flash('Bailed off the rail', 'bad');
      },
    };
  }

  private onBank(r: ComboResult): void {
    if (r.tricks.length > 1) this.ctx.hud.flash(`Combo x${r.multiplier}  +${r.total.toLocaleString('en-US')}`, 'great', 1.6);
  }

  private readIntent(): void {
    const input = this.ctx.input;
    const it = this.controller.intent;
    const frozen = !this.started || this.finished;
    let grab: GrabType | null = null;
    for (const g of GRAB_TYPES) {
      if (input.isDown(`grab${g}`)) {
        grab = g;
        break;
      }
    }
    const air = this.controller.state === 'air';
    it.steer = frozen ? 0 : input.axis('left', 'right');
    it.tuck = input.isDown('tuck');
    it.brake = input.isDown('brake') || (this.finished && this.controller.grounded);
    it.boost = !frozen && input.isDown('boost');
    // Arrows spin; A/D also spin in the air for comfort.
    it.spin = input.axis('spinLeft', 'spinRight') + (air ? input.axis('left', 'right') : 0);
    it.flip = input.axis('flipFront', 'flipBack');
    it.grab = grab;
    if (!frozen && input.wasPressed('jump')) this.jumpBuffer = 0.15;
    it.jump = this.jumpBuffer > 0 && this.controller.grounded;
    if (it.jump) this.jumpBuffer = 0;
  }

  fixedUpdate(dt: number): void {
    if (!this.started && !this.finished) {
      // Hold the rider in the start gate during the countdown.
      this.controller.velocity.set(0, 0, 0);
      return;
    }
    this.controller.fixedUpdate(dt);
    if (this.controller.state === 'ground') this.combo.tick(dt);
    else if (this.controller.state !== 'crashed') this.combo.hold();
  }

  update(dt: number): void {
    const { input, hud } = this.ctx;
    this.elapsed += dt;
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);

    if (input.wasPressed('menu')) {
      this.ctx.exitToMenu();
      return;
    }
    if (input.wasPressed('restart') || (this.finished && input.wasPressed('confirm'))) {
      this.restart();
      return;
    }
    if (input.wasPressed('help')) hud.toggleHelp();

    if (!this.started && !this.finished) {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.started = true;
        hud.flash('GO!', 'great', 0.8);
        hud.toggleHelp(false);
        this.controller.velocity.set(0, 0, 3);
      }
    }

    this.readIntent();

    if (this.started && !this.finished) {
      this.runTime += dt;
      if (this.terrain.isFinished(this.controller.position)) this.finish();
    }
    this.topSpeed = Math.max(this.topSpeed, this.controller.speed);

    this.controller.tumble(dt);
    this.syncModel(dt);
    this.camera.update(this.controller, dt);
    this.terrain.update(dt, this.controller.position);
    this.snow.update(dt, this.ctx.camera.position, this.elapsed);
    this.updateSpray(dt);
    this.spray.update(dt);
    this.updateHud();
    this.updateAudio();
  }

  private syncModel(dt: number): void {
    const c = this.controller;
    this.model.rig.quaternion.copy(c.orientation);
    const up = new THREE.Vector3(0, SkierModel.COM, 0);
    if (c.state === 'ground' || c.state === 'grind') up.applyQuaternion(c.orientation);
    if (c.state === 'crashed') up.set(0, 0.35, 0);
    this.model.rig.position.copy(c.position).add(up);
    const air = c.state === 'air';
    this.model.update(dt, {
      crouch: c.intent.tuck ? 0.85 : c.intent.brake ? 0.5 : 0.28 + Math.abs(c.lean) * 0.25,
      lean: c.lean,
      steer: c.intent.steer,
      grab: air ? c.currentGrab : null,
      airborne: air,
      grinding: c.state === 'grind',
      crashed: c.state === 'crashed',
      balance: c.balance,
      speed: c.speed,
      spinVel: air ? c.spinVel : 0,
      flipVel: air ? c.flipVel : 0,
      spinIntent: c.state === 'ground' ? c.intent.spin : 0,
      switchRiding: c.isSwitch,
      brake: c.intent.brake,
    });
  }

  private updateSpray(dt: number): void {
    const c = this.controller;
    if (c.state !== 'ground' || c.speed < 3) return;
    const rate = c.carveEffort * 160 + c.speed * 1.2;
    this.sprayAcc += rate * dt;
    const n = Math.floor(this.sprayAcc);
    if (n <= 0) return;
    this.sprayAcc -= n;
    const vel = c.velocity.clone().multiplyScalar(0.3).add(new THREE.Vector3(0, 1.2 + c.carveEffort * 2, 0));
    const side = new THREE.Vector3().crossVectors(c.normal, c.travelDirection).multiplyScalar(-Math.sign(c.lean || 1) * c.carveEffort * 3);
    vel.add(side);
    this.spray.emit(c.position, vel, 1.5 + c.carveEffort * 2, n, 0.7);
  }

  private puff(strength: number): void {
    const p = this.controller.position;
    this.spray.emit(p, new THREE.Vector3(0, 1.5, 0).addScaledVector(this.controller.velocity, 0.2), 3 + strength * 0.2, Math.min(120, 20 + strength * 6), 1.0);
  }

  private updateHud(): void {
    const { hud } = this.ctx;
    const c = this.controller;
    const kmh = Math.round(c.speed * 3.6);
    hud.setScore(this.combo.score);
    hud.setStats([
      `<b>${kmh}</b> km/h`,
      `${formatTime(this.runTime)}`,
      c.isSwitch && c.state === 'ground' ? '<i>switch</i>' : '',
    ]);
    hud.setProgress(this.terrain.progressAt(c.position));

    let live = '';
    if (c.state === 'air') live = liveAirLabel(c.spin, c.flip, c.currentGrab, c.isSwitch);
    else if (c.state === 'grind' && c.grindFeature) live = liveGrindLabel(c.grindFeature, c.grindStyle);
    if (live !== this.live) {
      hud.setLive(live);
      this.live = live;
    }
    hud.setMeter(c.state === 'grind' ? c.balance : null);

    if (this.combo.active) {
      const r = this.combo.current;
      const names = r.tricks.map((t) => t.name).join(' + ');
      hud.setCombo(`${names}<br><b>${r.base.toLocaleString('en-US')} × ${r.multiplier}</b>`, this.combo.windowLeft / 1.5);
    } else hud.setCombo('', 0);
  }

  private updateAudio(): void {
    const c = this.controller;
    const s = Math.min(1, c.speed / 28);
    this.ctx.audio.setLevels(s, c.state === 'ground' ? Math.min(1, c.carveEffort * 0.8 + s * 0.3) : 0, c.state === 'grind' ? 0.6 + s * 0.4 : 0);
  }

  private finish(): void {
    this.finished = true;
    this.combo.bank();
    this.ctx.audio.chime(true);
    const best = this.combo.bestTrick;
    const bestCombo = this.combo.bestCombo;
    this.ctx.hud.showResults('Run complete', [
      { label: 'Final score', value: this.combo.score.toLocaleString('en-US') },
      { label: 'Time', value: formatTime(this.runTime) },
      { label: 'Best trick', value: best ? `${best.name} (${best.points})` : '—' },
      { label: 'Best combo', value: bestCombo ? `x${bestCombo.multiplier} · ${bestCombo.total.toLocaleString('en-US')}` : '—' },
      { label: 'Top speed', value: `${Math.round(this.topSpeed * 3.6)} km/h` },
      { label: 'Crashes', value: String(this.crashes) },
    ], [
      { label: 'Ski again', key: 'Enter', onSelect: () => this.restart() },
      { label: 'Main menu', key: 'Esc', onSelect: () => this.ctx.exitToMenu() },
    ]);
  }

  /** Dev helper: jump to a spot on the course (used by automated checks). */
  debugTeleport(x: number, z: number, speed: number): void {
    this.started = true;
    this.countdown = 0;
    this.controller.reset();
    this.controller.position.set(x, this.terrain.heightAt(x, z), z);
    this.controller.velocity.set(0, 0, speed);
    this.camera.snap(this.controller);
    this.model.snap();
  }

  /** Dev helper: advance the simulation without rendering. */
  debugAdvance(seconds: number): void {
    const steps = Math.round(seconds * 120);
    for (let i = 0; i < steps; i++) {
      this.fixedUpdate(1 / 120);
      if (i % 2 === 0) this.update(1 / 60);
    }
  }

  debugState(): Record<string, unknown> {
    const c = this.controller;
    return { state: c.state, z: c.position.z, x: c.position.x, speed: c.speed, score: this.combo.score, live: this.live };
  }

  exit(): void {
    const { scene, hud, audio } = this.ctx;
    scene.remove(this.model.rig, this.snow.points, this.spray.points);
    this.model.dispose();
    this.terrain.dispose();
    hud.show(false);
    hud.hideOverlay();
    audio.silence();
  }
}

function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
