import * as THREE from 'three';

/** Light falling snow in a box that follows the camera. */
export class SnowFall {
  readonly points: THREE.Points;
  private velocities: Float32Array;
  private size = 60;

  constructor(count = 2500) {
    const pos = new Float32Array(count * 3);
    this.velocities = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this.size;
      pos[i * 3 + 1] = Math.random() * this.size * 0.6;
      pos[i * 3 + 2] = (Math.random() - 0.5) * this.size;
      this.velocities[i] = 0.6 + Math.random() * 1.2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.12,
      map: SnowFall.flakeTexture(),
      alphaTest: 0.01,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  private static flakeTexture(): THREE.Texture {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.6)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(c);
  }

  update(dt: number, center: THREE.Vector3, time: number): void {
    const attr = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const a = attr.array as Float32Array;
    const half = this.size / 2;
    const h = this.size * 0.6;
    const drift = Math.sin(time * 0.3) * 0.6;
    for (let i = 0; i < this.velocities.length; i++) {
      const j = i * 3;
      a[j] += drift * dt;
      a[j + 1] -= this.velocities[i] * dt;
      // Wrap around the camera so the volume always surrounds it.
      let x = a[j] + this.points.position.x - center.x;
      let y = a[j + 1] + this.points.position.y - center.y;
      let z = a[j + 2] + this.points.position.z - center.z;
      if (x < -half) x += this.size; else if (x > half) x -= this.size;
      if (y < -h / 2) y += h; else if (y > h / 2) y -= h;
      if (z < -half) z += this.size; else if (z > half) z -= this.size;
      a[j] = x;
      a[j + 1] = y;
      a[j + 2] = z;
    }
    this.points.position.copy(center);
    attr.needsUpdate = true;
  }
}
