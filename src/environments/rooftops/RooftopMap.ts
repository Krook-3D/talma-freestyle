import * as THREE from 'three';
import type { Checkpoint, ParkourWorld, Solid } from '../../modes/parkour/ParkourWorld';
import { Atmosphere } from '../../shared/render/Atmosphere';
import { makeTextTexture } from '../talma/textures';
import { makeFacadeTexture, makeRoofTexture } from './textures';

type Look = 'facade' | 'roof' | 'concrete' | 'metal' | 'wood' | 'billboard' | 'pipe';

interface Block extends Solid {
  look: Look;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * "Old Town Rooftops": a small, tight rooftop line at sunset. Every edge is
 * open, so a missed jump or a careless step means slipping off the roof.
 * Route: start roof -> slide under pipes -> climb a taller roof -> wall-run a
 * billboard over a wide gap -> balance a plank -> drop and roll -> finish.
 */
export class RooftopMap implements ParkourWorld {
  readonly name = 'Old Town Rooftops';
  readonly solids: Block[] = [];
  readonly checkpoints: Checkpoint[];
  readonly finish: Checkpoint;
  readonly killY = 6;
  readonly tokens: THREE.Vector3[] = [];
  private tokenSpots: THREE.Vector3[];
  private group = new THREE.Group();
  private tokenMeshes: THREE.Mesh[] = [];
  private atmosphere: Atmosphere | null = null;
  private scene: THREE.Scene | null = null;
  private disposables: Array<{ dispose(): void }> = [];
  private time = 0;

  constructor() {
    // B1 start roof
    this.building(-8, 0, 8, 16, 20);
    this.parapet(-8, 0, 8, 0.3, 20); // behind the start
    this.parapet(-8, 0, -7.7, 6, 20);
    this.block(-2, 20, 8, 2, 21.05, 9.4, 'metal'); // AC unit to vault
    this.block(4.5, 20, 12, 6, 21.6, 13.5, 'metal');
    // B2: pipes to slide under, vents to vault
    this.building(-7, 19.5, 9, 34, 19.5);
    this.block(-7, 20.45, 25.8, 9, 20.85, 26.2, 'pipe');
    this.block(-7, 19.5, 25.8, -6.6, 20.85, 26.2, 'metal');
    this.block(8.6, 19.5, 25.8, 9, 20.85, 26.2, 'metal');
    this.block(-1, 19.5, 29.5, 3, 20.6, 30.7, 'metal');
    this.block(5, 19.5, 30, 8, 20.7, 31, 'metal');
    // B3: taller, reach it with a wall climb + ledge grab
    this.building(-6, 37, 8, 52, 23);
    this.block(3, 23, 43, 6, 25.6, 46.5, 'concrete'); // stair house
    // Billboard for the wall run across the big gap
    this.block(-6.3, 23.4, 49, -5.9, 28, 61, 'billboard');
    this.block(-6.3, 23, 49.5, -5.9, 23.4, 50, 'metal');
    this.block(-6.3, 23, 60, -5.9, 23.4, 60.5, 'metal');
    // B4
    this.building(-6, 59.5, 8, 72, 23);
    this.block(0, 23, 66, 2.5, 24.1, 67.2, 'metal');
    // Plank to B5 (narrow: easy to slip off)
    this.block(8, 22.85, 64.4, 14, 23.05, 64.9, 'wood');
    this.building(14, 58, 28, 72, 23);
    this.parapet(27.7, 58, 28, 72, 23);
    this.block(18, 23, 62, 20, 26.5, 64, 'concrete'); // water tank base
    // B6: a lower roof, drop and roll
    this.building(14, 76, 30, 92, 17);
    this.block(16, 17, 80, 20, 20, 84, 'concrete');
    this.parapet(14, 91.7, 30, 92, 17);
    this.parapet(29.7, 76, 30, 92, 17);

    this.checkpoints = [
      { name: 'Start', position: v(0, 20, 3), yaw: 0, radius: 4 },
      { name: 'Pipe roof', position: v(1, 19.5, 22), yaw: 0, radius: 4 },
      { name: 'High roof', position: v(1, 23, 40), yaw: 0, radius: 4 },
      { name: 'Billboard roof', position: v(1, 23, 63), yaw: Math.PI / 2, radius: 4 },
      { name: 'Tank roof', position: v(17, 23, 68), yaw: 0, radius: 3.5 },
      { name: 'Low roof', position: v(22, 17, 79), yaw: 0, radius: 4 },
    ];
    this.finish = { name: 'Finish', position: v(23, 17, 88), yaw: 0, radius: 2.5 };
    this.tokenSpots = [
      v(0, 21.2, 12),
      v(1, 20.3, 26),
      v(1, 22.5, 35.5),
      v(-4.9, 25.2, 55),
      v(11, 24, 64.6),
      v(22, 27.5, 63),
      v(21, 19, 74),
      v(18, 20.8, 82),
    ];
    this.resetTokens();
  }

  private block(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, look: Look): void {
    this.solids.push({ min: v(x0, y0, z0), max: v(x1, y1, z1), look });
  }

  private building(x0: number, z0: number, x1: number, z1: number, h: number): void {
    this.block(x0, 0, z0, x1, h, z1, 'facade');
  }

  private parapet(x0: number, z0: number, x1: number, z1: number, h: number): void {
    this.block(x0, h, z0, x1, h + 0.9, z1, 'concrete');
  }

  collectToken(index: number): void {
    this.tokens.splice(index, 1);
    const m = this.tokenMeshes.splice(index, 1)[0];
    if (m) this.group.remove(m);
  }

  resetTokens(): void {
    this.tokens.length = 0;
    this.tokens.push(...this.tokenSpots.map((p) => p.clone()));
    if (this.scene) this.buildTokens();
  }

  // ------------------------------------------------------------ visuals

  build(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
    this.scene = scene;
    this.atmosphere = new Atmosphere(scene, renderer, { elevation: 9, azimuth: 235, fogColor: 0xe9c6a8, fogDensity: 0.0042 });
    this.atmosphere.sun.color.set(0xffc28a);
    this.atmosphere.sun.intensity = 2.8;

    const facade = makeFacadeTexture();
    const roof = makeRoofTexture();
    this.disposables.push(facade, roof);
    const mats: Record<Look, THREE.Material> = {
      facade: new THREE.MeshStandardMaterial({ map: facade, roughness: 0.85 }),
      roof: new THREE.MeshStandardMaterial({ map: roof, roughness: 0.95 }),
      concrete: new THREE.MeshStandardMaterial({ color: 0xa59d94, roughness: 0.9 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x8b949e, roughness: 0.45, metalness: 0.6 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.9 }),
      billboard: new THREE.MeshStandardMaterial({ map: makeTextTexture('FREERUN', '#ff4d1a', '#ffffff', 1024, 256), roughness: 0.6 }),
      pipe: new THREE.MeshStandardMaterial({ color: 0xc8a13a, roughness: 0.4, metalness: 0.7 }),
    };
    this.disposables.push(...Object.values(mats));

    for (const s of this.solids) {
      const geo = worldUVBox(s.min, s.max, s.look === 'billboard' ? 0 : 3);
      this.disposables.push(geo);
      const top = s.look === 'facade' ? mats.roof : mats[s.look];
      const mesh = new THREE.Mesh(geo, [mats[s.look], top]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    // Street far below and a skyline around the playable roofs.
    const streetGeo = new THREE.PlaneGeometry(1200, 1200).rotateX(-Math.PI / 2);
    const streetMat = new THREE.MeshStandardMaterial({ color: 0x3b3a3f, roughness: 1 });
    this.disposables.push(streetGeo, streetMat);
    const street = new THREE.Mesh(streetGeo, streetMat);
    street.receiveShadow = true;
    this.group.add(street);
    this.buildSkyline(mats.facade);
    this.buildDetails();
    this.buildTokens();

    const flag = makeTextTexture('FINISH', '#0d3b8c', '#ffffff', 512, 128);
    const flagMat = new THREE.MeshStandardMaterial({ map: flag, side: THREE.DoubleSide });
    const flagGeo = new THREE.PlaneGeometry(3, 0.75);
    this.disposables.push(flag, flagMat, flagGeo);
    const banner = new THREE.Mesh(flagGeo, flagMat);
    banner.position.copy(this.finish.position).add(v(0, 3, 0));
    this.group.add(banner);
    const ringGeo = new THREE.TorusGeometry(this.finish.radius, 0.06, 8, 40).rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x3fd1ff });
    this.disposables.push(ringGeo, ringMat);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.copy(this.finish.position).add(v(0, 0.05, 0));
    this.group.add(ring);
    scene.add(this.group);
  }

  private buildSkyline(mat: THREE.Material): void {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 70; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 55 + rnd() * 220;
      const cx = 10 + Math.cos(a) * r;
      const cz = 45 + Math.sin(a) * r;
      const w = 10 + rnd() * 18;
      const d = 10 + rnd() * 18;
      const h = 12 + rnd() * rnd() * 70;
      const geo = worldUVBox(v(cx - w / 2, 0, cz - d / 2), v(cx + w / 2, h, cz + d / 2), 3);
      this.disposables.push(geo);
      const m = new THREE.Mesh(geo, [mat, mat]);
      m.receiveShadow = true;
      this.group.add(m);
    }
  }

  private buildDetails(): void {
    // Water tank on legs, antennas and roof lights for silhouette.
    const tankMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.9 });
    const tankGeo = new THREE.CylinderGeometry(1.6, 1.6, 2.6, 16);
    const roofGeo = new THREE.ConeGeometry(1.75, 0.9, 16);
    const antMat = new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.7, roughness: 0.4 });
    const antGeo = new THREE.CylinderGeometry(0.05, 0.05, 6, 6);
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xff3020 });
    const lampGeo = new THREE.SphereGeometry(0.12, 8, 6);
    this.disposables.push(tankMat, tankGeo, roofGeo, antMat, antGeo, lampMat, lampGeo);
    const tank = new THREE.Mesh(tankGeo, tankMat);
    tank.position.set(19, 27.8, 63);
    const cap = new THREE.Mesh(roofGeo, tankMat);
    cap.position.set(19, 29.55, 63);
    tank.castShadow = cap.castShadow = true;
    this.group.add(tank, cap);
    for (const [x, y, z] of [
      [6, 20, 2],
      [-4, 23, 50],
      [26, 17, 90],
    ]) {
      const ant = new THREE.Mesh(antGeo, antMat);
      ant.position.set(x, y + 3, z);
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.position.set(x, y + 6.05, z);
      ant.castShadow = true;
      this.group.add(ant, lamp);
    }
  }

  private buildTokens(): void {
    for (const m of this.tokenMeshes) this.group.remove(m);
    this.tokenMeshes = [];
    const geo = new THREE.OctahedronGeometry(0.28);
    const mat = new THREE.MeshStandardMaterial({ color: 0x3fd1ff, emissive: 0x1a8fd0, emissiveIntensity: 1.2, roughness: 0.3 });
    this.disposables.push(geo, mat);
    for (const p of this.tokens) {
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(p);
      this.tokenMeshes.push(m);
      this.group.add(m);
    }
  }

  update(dt: number, focus: THREE.Vector3): void {
    this.time += dt;
    this.atmosphere?.follow(focus);
    this.tokenMeshes.forEach((m, i) => {
      m.rotation.y = this.time * 2 + i;
      m.position.y = this.tokens[i].y + Math.sin(this.time * 3 + i) * 0.12;
    });
  }

  dispose(): void {
    this.scene?.remove(this.group);
    this.atmosphere?.dispose();
    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
    this.group.clear();
  }
}

/**
 * Box geometry whose UVs are in world units / `scale`, so textures tile at
 * the same size on every block. Group 0 = sides, group 1 = top.
 */
function worldUVBox(min: THREE.Vector3, max: THREE.Vector3, scale: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const sides: number[] = [];
  const tops: number[] = [];
  const face = (corners: number[][], n: number[], uvs: number[][], top: boolean) => {
    const base = pos.length / 3;
    corners.forEach((c, i) => {
      pos.push(...c);
      nrm.push(...n);
      uv.push(...uvs[i]);
    });
    (top ? tops : sides).push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const [x0, y0, z0] = [min.x, min.y, min.z];
  const [x1, y1, z1] = [max.x, max.y, max.z];
  const s = scale || 1;
  const fit = scale === 0; // stretch the texture across the face (billboards)
  const U = (a: number, b: number, len: number) => (fit ? [a / len, b] : [a / s, b / s]);
  const w = x1 - x0;
  const d = z1 - z0;
  const h = y1 - y0;
  // +z, -z, +x, -x, +y, -y
  face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], [U(0, 0, w), U(w, 0, w), U(w, fit ? 1 : h, w), U(0, fit ? 1 : h, w)], false);
  face([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], [U(0, 0, w), U(w, 0, w), U(w, fit ? 1 : h, w), U(0, fit ? 1 : h, w)], false);
  face([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], [U(0, 0, d), U(d, 0, d), U(d, fit ? 1 : h, d), U(0, fit ? 1 : h, d)], false);
  face([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], [U(0, 0, d), U(d, 0, d), U(d, fit ? 1 : h, d), U(0, fit ? 1 : h, d)], false);
  face([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], [[x0 / 4, z1 / 4], [x1 / 4, z1 / 4], [x1 / 4, z0 / 4], [x0 / 4, z0 / 4]], true);
  face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], false);
  idx.push(...sides, ...tops);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.addGroup(0, sides.length, 0);
  geo.addGroup(sides.length, tops.length, 1);
  return geo;
}
