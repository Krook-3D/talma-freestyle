import type * as THREE from 'three';
import type { Environment } from '../../shared/world/Environment';

/** A grindable feature: a straight segment between two points on its top. */
export interface GrindFeature {
  kind: 'rail' | 'box';
  name: string;
  start: THREE.Vector3;
  end: THREE.Vector3;
  /** Width of the top surface (m). */
  width: number;
}

export interface SkiCheckpoint {
  position: THREE.Vector3;
  heading: number;
}

/**
 * What the skiing mode needs from an environment. Any mountain that
 * implements this can be skied, so new ski maps need no controller changes.
 */
export interface SkiTerrain extends Environment {
  /** Surface height including park features such as kickers. */
  heightAt(x: number, z: number): number;
  /** Unit surface normal at (x, z). */
  normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3;
  readonly grindFeatures: readonly GrindFeature[];
  readonly start: SkiCheckpoint;
  /** Distance along the course (0..1) for a world position. */
  progressAt(position: THREE.Vector3): number;
  /** True once the position has crossed the finish line. */
  isFinished(position: THREE.Vector3): boolean;
  /** Safe place to respawn after a crash near `position`. */
  respawnNear(position: THREE.Vector3): SkiCheckpoint;
}
