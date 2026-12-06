import type * as THREE from 'three';
import type { Environment } from '../../shared/world/Environment';

/** Solid axis-aligned block: rooftops, walls, ledges, vents, pipes... */
export interface Solid {
  min: THREE.Vector3;
  max: THREE.Vector3;
}

export interface Checkpoint {
  position: THREE.Vector3;
  yaw: number;
  radius: number;
  name: string;
}

/**
 * What the parkour mode needs from a map. Collision is plain boxes, which
 * keeps the controller simple, fast and predictable.
 */
export interface ParkourWorld extends Environment {
  readonly solids: readonly Solid[];
  readonly checkpoints: readonly Checkpoint[];
  readonly finish: Checkpoint;
  /** Falling below this height means you slipped off the roofs. */
  readonly killY: number;
  /** Collectible tokens, removed when picked up. */
  readonly tokens: THREE.Vector3[];
  collectToken(index: number): void;
  resetTokens(): void;
}
