import * as THREE from 'three';

/**
 * Pooled particle system for snow spray, landing puffs and similar effects.
 */
export class ParticleBurst {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private alpha: Float32Array;
  private next = 0;

  constructor(private capacity = 1500, color = 0xffffff, size = 0.22) {
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { color: { value: new THREE.Color(color) }, size: { value: size * 600 } },
      vertexShader: /* glsl */ `
        attribute float alpha;
        varying float vAlpha;
        uniform float size;
        void main() {
          vAlpha = alpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size / -mv.z * (0.6 + 0.4 * alpha);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          gl_FragColor = vec4(color, vAlpha * smoothstep(0.5, 0.1, d) * 0.85);
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  emit(origin: THREE.Vector3, velocity: THREE.Vector3, spread: number, count: number, life = 0.8): void {
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % this.capacity;
      const j = i * 3;
      this.pos[j] = origin.x + (Math.random() - 0.5) * 0.3;
      this.pos[j + 1] = origin.y + Math.random() * 0.1;
      this.pos[j + 2] = origin.z + (Math.random() - 0.5) * 0.3;
      this.vel[j] = velocity.x + (Math.random() - 0.5) * spread;
      this.vel[j + 1] = velocity.y + Math.random() * spread * 0.8;
      this.vel[j + 2] = velocity.z + (Math.random() - 0.5) * spread;
      this.life[i] = life * (0.6 + Math.random() * 0.6);
      this.alpha[i] = 1;
    }
  }

  update(dt: number): void {
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const j = i * 3;
      this.vel[j + 1] -= 6 * dt;
      const drag = Math.exp(-2.5 * dt);
      this.vel[j] *= drag;
      this.vel[j + 2] *= drag;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      this.alpha[i] = Math.max(0, Math.min(1, this.life[i] * 1.8));
    }
    this.points.geometry.getAttribute('position').needsUpdate = true;
    this.points.geometry.getAttribute('alpha').needsUpdate = true;
  }
}
