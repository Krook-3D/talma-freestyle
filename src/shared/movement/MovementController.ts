import type * as THREE from 'three';

/**
 * Minimal contract shared by every movement implementation
 * (SkiingController now, ParkourController later). Shared systems such as
 * the camera and HUD only depend on this interface, never on a concrete
 * controller, so new modes can plug in their own physics.
 */
export interface MovementController {
  /** World position of the character's feet. */
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  /** True when standing on a surface (ground, rail, wall run...). */
  readonly grounded: boolean;
  /** Direction the camera should follow (unit, horizontal). */
  readonly travelDirection: THREE.Vector3;
  fixedUpdate(dt: number): void;
  reset(): void;
}
