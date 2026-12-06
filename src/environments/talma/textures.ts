import * as THREE from 'three';
import { valueNoise } from '../../shared/world/noise';

/** Procedural snow albedo + normal map (tileable, generated at load). */
export function makeSnowTextures(size = 256): { map: THREE.Texture; normal: THREE.Texture } {
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      // Tileable noise: wrap coordinates on a period of 16 cells.
      const u = (x / size) * 16;
      const v = (y / size) * 16;
      let h = 0;
      let amp = 1;
      let f = 1;
      for (let o = 0; o < 4; o++) {
        const p = 16 * f;
        h += amp * tileNoise(u * f, v * f, p, o);
        amp *= 0.5;
        f *= 2;
      }
      heights[y * size + x] = h;
    }
  const albedo = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const h = heights[i];
      const sparkle = Math.random() < 0.004 ? 12 : 0;
      const c = Math.min(255, 236 + h * 10 + sparkle);
      albedo.set([c, c + 2 > 255 ? 255 : c + 2, 255, 255], i * 4);
      const hx = heights[y * size + ((x + 1) % size)] - heights[y * size + ((x - 1 + size) % size)];
      const hy = heights[((y + 1) % size) * size + x] - heights[((y - 1 + size) % size) * size + x];
      const n = new THREE.Vector3(-hx * 2, -hy * 2, 1).normalize();
      normal.set([(n.x * 0.5 + 0.5) * 255, (n.y * 0.5 + 0.5) * 255, (n.z * 0.5 + 0.5) * 255, 255], i * 4);
    }
  const map = new THREE.DataTexture(albedo, size, size);
  map.colorSpace = THREE.SRGBColorSpace;
  const nrm = new THREE.DataTexture(normal, size, size);
  for (const t of [map, nrm]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
  }
  return { map, normal: nrm };
}

function tileNoise(x: number, y: number, period: number, seed: number): number {
  // Blend four offset samples so the pattern repeats every `period` units.
  const fx = x / period;
  const fy = y / period;
  const a = valueNoise(x, y, seed);
  const b = valueNoise(x - period, y, seed);
  const c = valueNoise(x, y - period, seed);
  const d = valueNoise(x - period, y - period, seed);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

export function makeTextTexture(text: string, bg: string, fg: string, w: number, h: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = fg;
  ctx.font = `800 ${Math.floor(h * 0.62)}px "Segoe UI", Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + h * 0.03, w * 0.92);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
