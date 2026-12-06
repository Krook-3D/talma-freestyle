import type * as THREE from 'three';

/** A loadable world. Ski and parkour environments both implement this. */
export interface Environment {
  readonly name: string;
  /** Add meshes, lights and effects to the scene. */
  build(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void;
  /** Per-frame visual update (shadows following the player, etc.). */
  update(dt: number, focus: THREE.Vector3): void;
  dispose(): void;
}
