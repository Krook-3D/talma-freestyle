import * as THREE from 'three';
import type { GameContext, GameMode } from '../../core/GameMode';
import { OrbitFollowCamera } from '../../shared/camera/OrbitFollowCamera';
import { ParticleBurst } from '../../shared/effects/ParticleBurst';
import { ComboScorer } from '../../shared/scoring/ComboScorer';
import { ParkourController, type RunEvents, type RunState } from './ParkourController';
import type { Checkpoint, ParkourWorld } from './ParkourWorld';
import { PARKOUR_BINDINGS, PARKOUR_HELP_HTML } from './parkourControls';
import { RunnerModel } from './RunnerModel';

const LIVE_LABELS: Partial<Record<RunState, string>> = {
  wallrun: 'Wall run',
  climb: 'Wall climb',
  hang: 'Hanging · Space to climb · C to drop',
  slide: 'Slide',
  vault: 'Vault',
  roll: 'Roll',
};

/**
 * Parkour: freerunning across a rooftop map. Uses the same shared systems
 * as skiing (HUD, combo scoring, particles, audio) with its own movement
 * controller, camera rig and runner animation.
 */
export class ParkourMode implements GameMode {
  readonly id = 'parkour';
  readonly title = 'Parkour';
  private ctx!: GameContext;
  private world!: ParkourWorld;
  private controller!: ParkourController;
  private model = new RunnerModel();
  private camera!: OrbitFollowCamera;
  private combo = new ComboScorer(1.6);
  private dust = new ParticleBurst(600, 0xcfc6bb, 0.18);
  private checkpoint!: Checkpoint;
  private runTime = 0;
  private falls = 0;
  private tokens = 0;
  private totalTokens = 0;
  private finished = false;
  private respawnTimer = 0;
  private jumpBuffer = 0;
  private slideBuffer = 0;
  private live = '';
  private elapsed = 0;

  constructor(private worldFactory: () => ParkourWorld) {}

  enter(ctx: GameContext): void {
    this.ctx = ctx;
    ctx.input.setBindings(PARKOUR_BINDINGS);
    this.world = this.worldFactory();
    this.world.build(ctx.scene, ctx.renderer);
    this.totalTokens = this.world.tokens.length;
    this.controller = new ParkourController(this.world, this.events());
    this.camera = new OrbitFollowCamera(ctx.camera, ctx.renderer.domElement);
    this.camera.raycast = (from, dir, max) => this.raycast(from, dir, max);
    ctx.scene.add(this.model.rig, this.dust.points);
    ctx.hud.setHelp(PARKOUR_HELP_HTML);
    ctx.hud.show(true);
    ctx.hud.toggleHelp(true);
    this.combo.onBank = (r) => {
      if (r.tricks.length > 1) ctx.hud.flash(`Flow x${r.multiplier}  +${r.total.toLocaleString('en-US')}`, 'great', 1.5);
    };
    this.combo.onLose = () => ctx.hud.flash('Flow broken', 'bad', 1.0);
    this.restart();
  }

  private restart(): void {
    this.world.resetTokens();
    this.combo.reset();
    this.runTime = 0;
    this.falls = 0;
    this.tokens = 0;
    this.finished = false;
    this.checkpoint = this.world.checkpoints[0];
    this.respawn();
    this.ctx.hud.hideOverlay();
    this.ctx.hud.flash('Go!', 'great', 0.8);
  }

  private respawn(): void {
    this.controller.spawn(this.checkpoint.position, this.checkpoint.yaw);
    this.respawnTimer = 0;
    this.model.snap();
    this.camera.snap(this.controller, this.checkpoint.yaw);
  }

  private events(): RunEvents {
    return {
      move: (name, points) => {
        this.combo.add({ name, points });
        this.ctx.hud.flash(`${name}  +${points}`, 'good', 0.8);
      },
      land: (drop) => {
        this.model.absorb(drop);
        if (drop > 1.2) {
          this.ctx.audio.thump(Math.min(1, drop / 6));
          this.puff(6 + drop * 3);
        }
      },
      hardLanding: (drop) => {
        this.combo.lose();
        this.model.absorb(drop * 1.5);
        this.ctx.audio.thump(1);
        this.ctx.hud.flash('Hard landing · hold C to roll', 'bad', 1.4);
        this.puff(25);
      },
      fall: (reason) => {
        this.falls++;
        this.combo.lose();
        this.respawnTimer = 1.3;
        this.ctx.hud.flash(`${reason}!`, 'bad', 1.3);
        this.ctx.audio.chime(false);
      },
    };
  }

  private puff(n: number): void {
    this.dust.emit(this.controller.position, new THREE.Vector3(0, 1, 0), 2.5, Math.round(n), 0.7);
  }

  fixedUpdate(dt: number): void {
    if (this.finished) return;
    this.controller.fixedUpdate(dt);
    if (this.controller.state === 'ground') this.combo.tick(dt);
    else if (this.controller.state !== 'fallen' && this.controller.state !== 'stumble') this.combo.hold();
  }

  update(dt: number): void {
    const { input, hud } = this.ctx;
    const c = this.controller;
    this.elapsed += dt;
    if (input.wasPressed('menu')) {
      this.ctx.exitToMenu();
      return;
    }
    if (input.wasPressed('restart') || (this.finished && input.wasPressed('confirm'))) {
      this.restart();
      return;
    }
    if (input.wasPressed('help')) hud.toggleHelp();
    if (input.wasPressed('checkpoint') && !this.finished) {
      this.combo.lose();
      this.respawn();
    }

    // Camera-relative movement.
    this.camera.look(input.axis('lookLeft', 'lookRight'), input.axis('lookUp', 'lookDown'), dt);
    const fwd = this.camera.forward(new THREE.Vector3());
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const move = new THREE.Vector3()
      .addScaledVector(fwd, input.axis('back', 'forward'))
      .addScaledVector(right, input.axis('left', 'right'));
    if (move.lengthSq() > 1) move.normalize();
    if (input.wasPressed('jump')) this.jumpBuffer = 0.14;
    if (input.wasPressed('slide')) this.slideBuffer = 0.14;
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.slideBuffer = Math.max(0, this.slideBuffer - dt);
    const it = c.intent;
    it.move.copy(this.finished ? new THREE.Vector3() : move);
    it.sprint = input.isDown('sprint');
    it.slideHeld = input.isDown('slide');
    if (this.jumpBuffer > 0) {
      it.jump = true;
      this.jumpBuffer = 0;
    }
    if (this.slideBuffer > 0) {
      it.slide = true;
      this.slideBuffer = 0;
    }
    if (input.wasPressed('flip')) it.flip = true;

    if (this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) this.respawn();
    }
    if (!this.finished) {
      this.runTime += dt;
      this.checkProgress();
    }

    this.model.update(dt, c);
    if (c.state !== 'fallen') this.camera.update(c, dt);
    this.world.update(dt, c.position);
    this.dust.update(dt);
    this.updateHud();
    const s = Math.min(1, c.speed / 9);
    this.ctx.audio.setLevels(0.15 + s * 0.4, c.state === 'slide' ? 0.6 : 0, c.state === 'wallrun' ? 0.3 : 0);
  }

  private checkProgress(): void {
    const c = this.controller;
    const p = c.position;
    if (c.grounded) {
      for (const cp of this.world.checkpoints) {
        if (cp === this.checkpoint) continue;
        const i = this.world.checkpoints.indexOf(cp);
        if (i <= this.world.checkpoints.indexOf(this.checkpoint)) continue;
        if (Math.abs(p.y - cp.position.y) < 1 && Math.hypot(p.x - cp.position.x, p.z - cp.position.z) < cp.radius) {
          this.checkpoint = cp;
          this.ctx.hud.flash(`Checkpoint · ${cp.name}`, 'info', 1.2);
        }
      }
      const f = this.world.finish;
      if (Math.abs(p.y - f.position.y) < 1 && Math.hypot(p.x - f.position.x, p.z - f.position.z) < f.radius) this.finish();
    }
    const chest = p.clone().add(new THREE.Vector3(0, 1, 0));
    for (let i = this.world.tokens.length - 1; i >= 0; i--) {
      if (this.world.tokens[i].distanceTo(chest) < 1.1) {
        this.world.collectToken(i);
        this.tokens++;
        this.combo.score += 100;
        this.combo.hold();
        this.ctx.audio.chime(true);
        this.ctx.hud.flash(`Token ${this.tokens}/${this.totalTokens}  +100`, 'great', 0.9);
      }
    }
  }

  private finish(): void {
    this.finished = true;
    this.combo.bank();
    this.ctx.audio.chime(true);
    const best = this.combo.bestCombo;
    this.ctx.hud.showResults('Route complete', [
      { label: 'Final score', value: this.combo.score.toLocaleString('en-US') },
      { label: 'Time', value: formatTime(this.runTime) },
      { label: 'Tokens', value: `${this.tokens} / ${this.totalTokens}` },
      { label: 'Best flow', value: best ? `x${best.multiplier} · ${best.total.toLocaleString('en-US')}` : '—' },
      { label: 'Falls', value: String(this.falls) },
    ], [
      { label: 'Run again', key: 'Enter', onSelect: () => this.restart() },
      { label: 'Main menu', key: 'Esc', onSelect: () => this.ctx.exitToMenu() },
    ]);
  }

  private updateHud(): void {
    const { hud } = this.ctx;
    const c = this.controller;
    hud.setScore(this.combo.score);
    hud.setStats([`<b>${(c.speed * 3.6).toFixed(0)}</b> km/h`, formatTime(this.runTime), `${this.tokens}/${this.totalTokens} tokens`]);
    const cps = this.world.checkpoints;
    hud.setProgress(cps.indexOf(this.checkpoint) / cps.length);
    const live = c.flipping ? 'Flip' : (LIVE_LABELS[c.state] ?? '');
    if (live !== this.live) {
      hud.setLive(live);
      this.live = live;
    }
    hud.setMeter(null);
    if (this.combo.active) {
      const r = this.combo.current;
      hud.setCombo(`${r.tricks.map((t) => t.name).join(' + ')}<br><b>${r.base.toLocaleString('en-US')} × ${r.multiplier}</b>`, this.combo.windowLeft / 1.6);
    } else hud.setCombo('', 0);
  }

  /** Free distance along a ray against the map's boxes. */
  private raycast(from: THREE.Vector3, dir: THREE.Vector3, max: number): number {
    let best = max;
    for (const s of this.world.solids) {
      let t0 = 0;
      let t1 = best;
      let hit = true;
      for (const a of ['x', 'y', 'z'] as const) {
        const d = dir[a];
        if (Math.abs(d) < 1e-8) {
          if (from[a] < s.min[a] || from[a] > s.max[a]) hit = false;
          continue;
        }
        let ta = (s.min[a] - from[a]) / d;
        let tb = (s.max[a] - from[a]) / d;
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
        if (t0 > t1) hit = false;
      }
      if (hit && t0 > 0 && t0 < best) best = t0;
    }
    return best;
  }

  /** Dev helper used by automated checks. */
  debugAdvance(seconds: number): void {
    const steps = Math.round(seconds * 120);
    for (let i = 0; i < steps; i++) {
      this.fixedUpdate(1 / 120);
      if (i % 2 === 0) this.update(1 / 60);
    }
  }

  exit(): void {
    const { scene, hud, audio } = this.ctx;
    scene.remove(this.model.rig, this.dust.points);
    this.model.dispose();
    this.camera.dispose();
    this.world.dispose();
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
