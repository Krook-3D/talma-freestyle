import * as THREE from 'three';
import { Engine } from './core/Engine';
import { GameModeManager } from './core/GameModeManager';
import type { GameContext } from './core/GameMode';
import { Input } from './core/Input';
import { TalmaGlacier } from './environments/talma/TalmaGlacier';
import { SkiingMode } from './modes/skiing/SkiingMode';
import { AudioManager } from './shared/audio/AudioManager';
import { Hud } from './shared/ui/Hud';

const engine = new Engine(document.getElementById('app')!);
const input = new Input();
const hud = new Hud(document.getElementById('ui')!);
const audio = new AudioManager();
input.onAnyKey(() => audio.unlock());
window.addEventListener('pointerdown', () => audio.unlock());

const ctx: GameContext = {
  renderer: engine.renderer,
  scene: engine.scene,
  camera: engine.camera,
  input,
  hud,
  audio,
  exitToMenu: () => showMenu(),
};

const modes = new GameModeManager(ctx);
modes.register({
  id: 'skiing',
  title: 'Freestyle Skiing',
  subtitle: 'Talma Glacier slopestyle · kickers, rails, big air',
  available: true,
  create: () => new SkiingMode(() => new TalmaGlacier()),
});
modes.register({
  id: 'parkour',
  title: 'Parkour',
  subtitle: 'Coming later · rooftops, wall runs, freerunning',
  available: false,
});

let menuTerrain: TalmaGlacier | null = null;

function showMenu(): void {
  modes.stop();
  if (!menuTerrain) {
    menuTerrain = new TalmaGlacier();
    menuTerrain.build(engine.scene, engine.renderer);
  }
  input.setBindings({ start: ['Enter', 'Space'] });
  hud.showMenu(
    'Freestyle',
    'Drop in at Talma Glacier. Build speed, hit the kickers, grind the rails and stomp your landings.',
    modes.list().map((m) => ({
      title: m.title,
      subtitle: m.subtitle,
      enabled: m.available,
      onSelect: () => startMode(m.id),
    })),
    'Press <kbd>Enter</kbd> to drop in · best on desktop with a keyboard',
  );
}

function startMode(id: string): void {
  hud.hideOverlay();
  if (menuTerrain) {
    menuTerrain.dispose();
    menuTerrain = null;
  }
  audio.unlock();
  modes.start(id);
}

let t = 0;
engine.start(
  (dt) => modes.active?.fixedUpdate(dt),
  (dt) => {
    hud.update(dt);
    if (modes.active) {
      modes.active.update(dt);
    } else {
      t += dt;
      if (input.wasPressed('start')) startMode('skiing');
      const r = 90;
      engine.camera.position.set(Math.sin(t * 0.05) * r, 40 + Math.sin(t * 0.1) * 5, 160 + Math.cos(t * 0.05) * r);
      engine.camera.lookAt(0, -60, 320);
      menuTerrain?.update(dt, new THREE.Vector3(0, -40, 250));
    }
    input.endFrame();
  },
);
showMenu();

if (import.meta.env.DEV) {
  (window as unknown as { __freestyle: unknown }).__freestyle = { modes, input };
}
