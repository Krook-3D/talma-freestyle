import type * as THREE from 'three';
import type { Input } from './Input';
import type { Hud } from '../shared/ui/Hud';
import type { AudioManager } from '../shared/audio/AudioManager';

/** Shared services every game mode receives. */
export interface GameContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  input: Input;
  hud: Hud;
  audio: AudioManager;
  /** Ask the app to leave the current mode and return to the main menu. */
  exitToMenu(): void;
}

/**
 * A playable mode (Freestyle Skiing, later Parkour). Each mode owns its own
 * environment, movement controller, trick rules and HUD content, and only
 * talks to the rest of the game through the GameContext.
 */
export interface GameMode {
  readonly id: string;
  readonly title: string;
  enter(ctx: GameContext): void;
  /** Fixed-rate simulation step. */
  fixedUpdate(dt: number): void;
  /** Per-frame update for visuals, camera and UI (alpha unused for now). */
  update(dt: number): void;
  exit(): void;
}
