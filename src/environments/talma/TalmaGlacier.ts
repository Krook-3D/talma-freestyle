import * as THREE from 'three';
import type { GrindFeature, SkiCheckpoint, SkiTerrain } from '../../modes/skiing/SkiTerrain';
import { Atmosphere } from '../../shared/render/Atmosphere';
import { fbm, ridged, smoothstep } from '../../shared/world/noise';
import {
  COURSE_HALF_WIDTH as W,
  FINISH_Z,
  GRINDS,
  KICKERS,
  NATURAL_BUMPS,
  PROFILE,
  START_Z,
  type KickerDef,
} from './course';
import { makeTextTexture, makeSnowTextures } from './textures';

const PROFILE_MIN_Z = -600;
const PROFILE_MAX_Z = 2400;
const PROFILE_STEP = 0.25;

interface Kicker extends KickerDef {
  length: number;
  startZ: number;
}

/**
 * Talma Glacier: a glacier valley with a full slopestyle line — start
 * section, two rail gardens, a kicker line, a step-down, a big air and a
 * finish area, framed by ice walls and ridged peaks.
 */
export class TalmaGlacier implements SkiTerrain {
  readonly name = 'Talma Glacier';
  readonly grindFeatures: GrindFeature[] = [];
  readonly start: SkiCheckpoint;
  private profile: Float32Array;
  private slopes: Float32Array;
  private kickers: Kicker[];
  private group = new THREE.Group();
  private atmosphere: Atmosphere | null = null;
  private scene: THREE.Scene | null = null;
  private disposables: Array<{ dispose(): void }> = [];

  constructor() {
    ({ heights: this.profile, slopes: this.slopes } = buildProfile());
    this.kickers = KICKERS.map((k) => {
      const ground = Math.atan(this.slopeAt(k.lipZ - 4));
      const rel = THREE.MathUtils.degToRad(k.lipAngle) + ground;
      const length = (2 * k.height) / Math.tan(rel);
      return { ...k, length, startZ: k.lipZ - length };
    });
    for (const g of GRINDS) {
      const xEnd = g.xEnd ?? g.x;
      this.grindFeatures.push({
        kind: g.kind,
        name: g.name,
        width: g.width,
        start: new THREE.Vector3(g.x, this.baseHeight(g.x, g.zStart) + g.height, g.zStart),
        end: new THREE.Vector3(xEnd, this.baseHeight(xEnd, g.zEnd) + g.height, g.zEnd),
      });
    }
    this.start = { position: new THREE.Vector3(0, this.baseHeight(0, START_Z), START_Z), heading: 0 };
  }

  // ---------------------------------------------------------------- height

  /** Height of the course centreline profile at z. */
  private profileAt(z: number): number {
    const f = (Math.max(PROFILE_MIN_Z, Math.min(PROFILE_MAX_Z, z)) - PROFILE_MIN_Z) / PROFILE_STEP;
    const i = Math.min(Math.floor(f), this.profile.length - 2);
    const t = f - i;
    return this.profile[i] * (1 - t) + this.profile[i + 1] * t;
  }

  /** Downhill gradient (tan of slope angle) at z. */
  private slopeAt(z: number): number {
    const f = (Math.max(PROFILE_MIN_Z, Math.min(PROFILE_MAX_Z, z)) - PROFILE_MIN_Z) / PROFILE_STEP;
    return this.slopes[Math.min(Math.floor(f), this.slopes.length - 1)];
  }

  /** Snow surface without park features. */
  baseHeight(x: number, z: number): number {
    const ax = Math.abs(x);
    let h = this.profileAt(z) + 0.0016 * x * x;
    if (ax > W) {
      const d = ax - W;
      h += (d * d * 0.018) / (1 + d / 220);
    }
    // Ridged peaks rising away from the valley floor.
    const mountain = smoothstep(W + 110, 900, ax) + smoothstep(-80, -500, z) * 0.6;
    if (mountain > 0) h += ridged(x / 420 + 3.1, z / 420, 5) * mountain * 620;
    // Small rolls on the piste, bigger lumps on the walls.
    const roughness = 0.22 + smoothstep(W - 6, W + 25, ax) * 5;
    h += fbm(x / 38, z / 38, 4, 3) * roughness;
    for (const [bx, bz, r, bh] of NATURAL_BUMPS) {
      const dx = x - bx;
      const dz = z - bz;
      const d2 = (dx * dx + dz * dz) / (r * r);
      if (d2 < 9) h += bh * Math.exp(-d2);
    }
    return h;
  }

  private kickerTop(k: Kicker, x: number, z: number): number {
    const u = (z - k.startZ) / k.length;
    return this.baseHeight(x, z) + k.height * u * u;
  }

  private kickerAt(x: number, z: number): Kicker | null {
    for (const k of this.kickers) {
      if (z >= k.startZ && z <= k.lipZ && Math.abs(x - k.x) <= k.width / 2) return k;
    }
    return null;
  }

  heightAt(x: number, z: number): number {
    const k = this.kickerAt(x, z);
    return k ? this.kickerTop(k, x, z) : this.baseHeight(x, z);
  }

  normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    // Differentiate the surface the point is on, so the lip edge of a kicker
    // never produces a bogus normal.
    const k = this.kickerAt(x, z);
    const f = k ? (px: number, pz: number) => this.kickerTop(k, px, pz) : (px: number, pz: number) => this.baseHeight(px, pz);
    const e = 0.25;
    const dx = f(x + e, z) - f(x - e, z);
    const dz = f(x, z + e) - f(x, z - e);
    return out.set(-dx, 2 * e, -dz).normalize();
  }

  progressAt(p: THREE.Vector3): number {
    return (p.z - START_Z) / (FINISH_Z - START_Z);
  }

  isFinished(p: THREE.Vector3): boolean {
    return p.z >= FINISH_Z;
  }

  respawnNear(p: THREE.Vector3): SkiCheckpoint {
    let z = Math.max(START_Z, p.z);
    // Never respawn on a takeoff or in a gap.
    for (const k of this.kickers) {
      if (z > k.startZ - 6 && z < k.lipZ + 16) z = k.lipZ + 18;
    }
    const x = Math.max(-W + 4, Math.min(W - 4, p.x));
    return { position: new THREE.Vector3(x, this.heightAt(x, z), z), heading: 0 };
  }

  // ---------------------------------------------------------------- visuals

  build(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
    this.scene = scene;
    this.atmosphere = new Atmosphere(scene, renderer, { elevation: 24, azimuth: 205, fogColor: 0xc9dbef, fogDensity: 0.00045 });
    const tex = makeSnowTextures();
    this.disposables.push(tex.map, tex.normal);

    const snow = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: tex.map,
      normalMap: tex.normal,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.78,
      metalness: 0,
    });
    this.disposables.push(snow);

    const near = this.buildTerrain(-280, 280, -160, 900, 2.5, snow, 0);
    near.receiveShadow = true;
    this.group.add(near);
    const far = this.buildTerrain(-3200, 3200, -3200, 4200, 60, snow, -280, 900, -160);
    this.group.add(far);

    this.buildKickers();
    this.buildGrinds();
    this.buildMarkers();
    this.buildLift();
    this.buildRocks();
    scene.add(this.group);
  }

  private terrainColor(x: number, z: number, ny: number, h: number, out: THREE.Color): void {
    const ax = Math.abs(x);
    const snow = new THREE.Color(0xf4f8fd);
    const groomed = new THREE.Color(0xe9f0fa);
    const ice = new THREE.Color(0x8fc6e8);
    const rock = new THREE.Color(0x5b5f68);
    out.copy(ax < W ? groomed : snow);
    const iceAmount = smoothstep(0.86, 0.68, ny) * (0.55 + 0.45 * fbm(x / 60, z / 60, 2, 9));
    out.lerp(ice, Math.max(0, Math.min(1, iceAmount)) * smoothstep(W + 5, W + 40, ax));
    const rockAmount = smoothstep(0.62, 0.45, ny);
    out.lerp(rock, rockAmount);
    // Wind-polished snow at the very top of the peaks.
    if (h > 260) out.lerp(snow, smoothstep(260, 420, h) * 0.6);
  }

  private buildTerrain(
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    step: number,
    material: THREE.Material,
    holeDrop: number,
    holeZ1 = 0,
    holeZ0 = 0,
  ): THREE.Mesh {
    const nx = Math.round((x1 - x0) / step) + 1;
    const nz = Math.round((z1 - z0) / step) + 1;
    const pos = new Float32Array(nx * nz * 3);
    const col = new Float32Array(nx * nz * 3);
    const uv = new Float32Array(nx * nz * 2);
    const c = new THREE.Color();
    const n = new THREE.Vector3();
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const x = x0 + ix * step;
        const z = z0 + iz * step;
        let h = this.baseHeight(x, z);
        const e = Math.max(1, step * 0.5);
        n.set(this.baseHeight(x - e, z) - this.baseHeight(x + e, z), 2 * e, this.baseHeight(x, z - e) - this.baseHeight(x, z + e)).normalize();
        // The far mesh sinks under the detailed one to avoid overlap.
        if (holeDrop && Math.abs(x) < 250 && z > holeZ0 + step && z < holeZ1 - step) h += holeDrop;
        const i = iz * nx + ix;
        pos.set([x, h, z], i * 3);
        this.terrainColor(x, z, n.y, h - this.profileAt(z), c);
        col.set([c.r, c.g, c.b], i * 3);
        uv.set([x / 7, z / 7], i * 2);
      }
    }
    const idx: number[] = [];
    for (let iz = 0; iz < nz - 1; iz++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const a = iz * nx + ix;
        const b = a + 1;
        const cc = a + nx;
        const d = cc + 1;
        idx.push(a, cc, b, b, cc, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.disposables.push(geo);
    return new THREE.Mesh(geo, material);
  }

  private buildKickers(): void {
    const mat = new THREE.MeshStandardMaterial({ color: 0xd9e6f5, roughness: 0.55 });
    const lipMat = new THREE.MeshStandardMaterial({ color: 0x1f6fff, roughness: 0.6 });
    this.disposables.push(mat, lipMat);
    for (const k of this.kickers) {
      const nx = 8;
      const nz = 20;
      const pos: number[] = [];
      const idx: number[] = [];
      const x0 = k.x - k.width / 2;
      const vid = (ix: number, iz: number) => iz * nx + ix;
      for (let iz = 0; iz < nz; iz++) {
        const z = k.startZ + (iz / (nz - 1)) * k.length;
        for (let ix = 0; ix < nx; ix++) {
          const x = x0 + (ix / (nx - 1)) * k.width;
          pos.push(x, this.kickerTop(k, x, z), z);
        }
      }
      for (let iz = 0; iz < nz - 1; iz++)
        for (let ix = 0; ix < nx - 1; ix++) {
          const a = vid(ix, iz);
          idx.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
        }
      // Side walls and the vertical back of the lip, down into the snow.
      const ring: Array<[number, number]> = [];
      for (let iz = 0; iz < nz; iz++) ring.push([0, iz]);
      for (let ix = 1; ix < nx; ix++) ring.push([ix, nz - 1]);
      for (let iz = nz - 2; iz >= 0; iz--) ring.push([nx - 1, iz]);
      const base = pos.length / 3;
      for (const [ix, iz] of ring) {
        const v = vid(ix, iz) * 3;
        const x = pos[v];
        const z = pos[v + 2];
        pos.push(x, this.baseHeight(x, z) - 0.6, z);
      }
      for (let r = 0; r < ring.length - 1; r++) {
        const top0 = vid(ring[r][0], ring[r][1]);
        const top1 = vid(ring[r + 1][0], ring[r + 1][1]);
        const b0 = base + r;
        const b1 = base + r + 1;
        idx.push(top0, top1, b0, b0, top1, b1);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      this.disposables.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mat.side = THREE.DoubleSide;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);

      // Blue dye line across the lip, like real park crews paint.
      const lipGeo = new THREE.BoxGeometry(k.width, 0.04, 0.6);
      this.disposables.push(lipGeo);
      const lip = new THREE.Mesh(lipGeo, lipMat);
      const lz = k.lipZ - 0.2;
      lip.position.set(k.x, this.kickerTop(k, k.x, lz) + 0.01, lz);
      const n = this.normalAt(k.x, lz - 0.05, new THREE.Vector3());
      lip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
      this.group.add(lip);
      this.addSign(k.label.toUpperCase(), new THREE.Vector3(k.x + k.width / 2 + 2.5, 0, k.startZ - 8));
    }
  }

  private buildGrinds(): void {
    const railMat = new THREE.MeshStandardMaterial({ color: 0xd8dde6, metalness: 0.9, roughness: 0.25 });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x2b2f38, metalness: 0.6, roughness: 0.5 });
    const boxTop = new THREE.MeshStandardMaterial({ color: 0xe7e9ee, metalness: 0.3, roughness: 0.35 });
    const boxSide = new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.55 });
    this.disposables.push(railMat, postMat, boxTop, boxSide);
    for (const g of this.grindFeatures) {
      const dir = new THREE.Vector3().subVectors(g.end, g.start);
      const len = dir.length();
      dir.normalize();
      const mid = new THREE.Vector3().addVectors(g.start, g.end).multiplyScalar(0.5);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      if (g.kind === 'rail') {
        const geo = new THREE.CylinderGeometry(0.05, 0.05, len, 10).rotateX(Math.PI / 2);
        const rail = new THREE.Mesh(geo, railMat);
        rail.position.copy(mid);
        rail.quaternion.copy(q);
        rail.castShadow = true;
        this.group.add(rail);
        this.disposables.push(geo);
        const posts = Math.max(2, Math.round(len / 5));
        for (let i = 0; i <= posts; i++) {
          const p = new THREE.Vector3().lerpVectors(g.start, g.end, i / posts);
          const ground = this.baseHeight(p.x, p.z) - 0.3;
          const h = p.y - ground;
          const pg = new THREE.CylinderGeometry(0.04, 0.04, h, 6);
          this.disposables.push(pg);
          const post = new THREE.Mesh(pg, postMat);
          post.position.set(p.x, ground + h / 2, p.z);
          post.castShadow = true;
          this.group.add(post);
        }
      } else {
        const depth = 0.9;
        const geo = new THREE.BoxGeometry(g.width, depth, len);
        this.disposables.push(geo);
        const box = new THREE.Mesh(geo, [boxSide, boxSide, boxTop, boxSide, boxSide, boxSide]);
        box.position.copy(mid).addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(q), -depth / 2);
        box.quaternion.copy(q);
        box.castShadow = true;
        box.receiveShadow = true;
        this.group.add(box);
      }
    }
  }

  private addSign(text: string, at: THREE.Vector3): void {
    const tex = makeTextTexture(text, '#0b1a33', '#ffffff', 512, 128);
    this.disposables.push(tex);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
    const geo = new THREE.PlaneGeometry(4, 1);
    this.disposables.push(mat, geo);
    const sign = new THREE.Mesh(geo, mat);
    const y = this.baseHeight(at.x, at.z);
    sign.position.set(at.x, y + 2.2, at.z);
    sign.rotation.y = Math.PI;
    sign.castShadow = true;
    this.group.add(sign);
    const postGeo = new THREE.CylinderGeometry(0.05, 0.05, 2.2, 6);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x333333 });
    this.disposables.push(postGeo, postMat);
    for (const dx of [-1.6, 1.6]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(at.x + dx, y + 1.1, at.z + 0.02);
      this.group.add(post);
    }
  }

  private buildBanner(text: string, z: number, color: string, width: number): void {
    const tex = makeTextTexture(text, color, '#ffffff', 1024, 160);
    this.disposables.push(tex);
    const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.7 });
    const geo = new THREE.PlaneGeometry(width, width * 0.156);
    const postGeo = new THREE.BoxGeometry(0.5, 6, 0.5);
    const postMat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    this.disposables.push(mat, geo, postGeo, postMat);
    const y = this.baseHeight(0, z);
    const banner = new THREE.Mesh(geo, mat);
    banner.position.set(0, y + 5.2, z);
    banner.rotation.y = Math.PI;
    banner.castShadow = true;
    this.group.add(banner);
    for (const x of [-width / 2, width / 2]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(x, this.baseHeight(x, z) + 3, z);
      post.castShadow = true;
      this.group.add(post);
    }
  }

  private buildMarkers(): void {
    this.buildBanner('TALMA GLACIER', START_Z + 14, '#0d3b8c', 14);
    this.buildBanner('FINISH', FINISH_Z, '#d4142a', 22);

    // Piste edge poles with flags.
    const poleGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.8, 6);
    const flagGeo = new THREE.PlaneGeometry(0.6, 0.4);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const flagMats = [
      new THREE.MeshStandardMaterial({ color: 0xff4d1a, side: THREE.DoubleSide }),
      new THREE.MeshStandardMaterial({ color: 0x1a7bff, side: THREE.DoubleSide }),
    ];
    this.disposables.push(poleGeo, flagGeo, poleMat, ...flagMats);
    const count = Math.floor((FINISH_Z - 20) / 24);
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, count * 2);
    const flags = flagMats.map((m) => new THREE.InstancedMesh(flagGeo, m, count));
    const m = new THREE.Matrix4();
    for (let i = 0; i < count; i++) {
      const z = 20 + i * 24;
      [-1, 1].forEach((side, s) => {
        const x = side * (W + 1.5);
        const y = this.baseHeight(x, z);
        poles.setMatrixAt(i * 2 + s, m.makeTranslation(x, y + 0.9, z));
        flags[s].setMatrixAt(i, m.makeTranslation(x + 0.3 * -side, y + 1.55, z));
      });
    }
    poles.castShadow = true;
    this.group.add(poles, ...flags);

    // Safety netting around the finish area.
    const netGeo = new THREE.BoxGeometry(0.05, 1.2, 4);
    const netMat = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.8 });
    this.disposables.push(netGeo, netMat);
    const nets = new THREE.InstancedMesh(netGeo, netMat, 60);
    for (let i = 0; i < 30; i++) {
      const z = FINISH_Z - 40 + i * 4;
      [-1, 1].forEach((side, s) => {
        const x = side * 24;
        nets.setMatrixAt(i * 2 + s, m.makeTranslation(x, this.baseHeight(x, z) + 0.6, z));
      });
    }
    nets.castShadow = true;
    this.group.add(nets);
  }

  private buildLift(): void {
    const x = -62;
    const towerGeo = new THREE.CylinderGeometry(0.35, 0.5, 12, 8);
    const armGeo = new THREE.BoxGeometry(5, 0.4, 0.4);
    const mat = new THREE.MeshStandardMaterial({ color: 0x8a8f99, metalness: 0.7, roughness: 0.4 });
    this.disposables.push(towerGeo, armGeo, mat);
    const tops: THREE.Vector3[] = [];
    for (let z = -60; z <= 820; z += 80) {
      const y = this.baseHeight(x, z);
      const tower = new THREE.Mesh(towerGeo, mat);
      tower.position.set(x, y + 6, z);
      tower.castShadow = true;
      const arm = new THREE.Mesh(armGeo, mat);
      arm.position.set(x, y + 12, z);
      this.group.add(tower, arm);
      tops.push(new THREE.Vector3(x, y + 11.8, z));
    }
    const cableMat = new THREE.LineBasicMaterial({ color: 0x222222 });
    this.disposables.push(cableMat);
    for (const dx of [-2.3, 2.3]) {
      const pts = tops.map((p) => p.clone().add(new THREE.Vector3(dx, 0, 0)));
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      this.disposables.push(geo);
      this.group.add(new THREE.Line(geo, cableMat));
    }
    // Chairs hanging from the cable.
    const chairGeo = new THREE.BoxGeometry(1.6, 0.9, 0.7);
    const chairMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8 });
    this.disposables.push(chairGeo, chairMat);
    const chairs = new THREE.InstancedMesh(chairGeo, chairMat, 40);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 40; i++) {
      const t = (i / 40) * (tops.length - 1);
      const a = tops[Math.floor(t)];
      const b = tops[Math.min(tops.length - 1, Math.floor(t) + 1)];
      const p = new THREE.Vector3().lerpVectors(a, b, t - Math.floor(t));
      chairs.setMatrixAt(i, m.makeTranslation(p.x + (i % 2 ? 2.3 : -2.3), p.y - 2.2, p.z));
    }
    chairs.castShadow = true;
    this.group.add(chairs);
  }

  private buildRocks(): void {
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x4f535b, roughness: 0.95, flatShading: true });
    this.disposables.push(geo, mat);
    const count = 220;
    const rocks = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    let seed = 42;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < count; i++) {
      const side = rnd() < 0.5 ? -1 : 1;
      const x = side * (W + 14 + rnd() * 220);
      const z = -100 + rnd() * 980;
      const size = 0.6 + rnd() * rnd() * 5;
      q.setFromEuler(new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6));
      s.set(size, size * (0.5 + rnd() * 0.5), size);
      m.compose(new THREE.Vector3(x, this.baseHeight(x, z) + size * 0.2, z), q, s);
      rocks.setMatrixAt(i, m);
    }
    rocks.castShadow = true;
    rocks.receiveShadow = true;
    this.group.add(rocks);
  }

  update(_dt: number, focus: THREE.Vector3): void {
    this.atmosphere?.follow(focus);
  }

  dispose(): void {
    this.scene?.remove(this.group);
    this.atmosphere?.dispose();
    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
    this.group.clear();
  }
}

/** Integrate the segment list into a smoothed height table along z. */
function buildProfile(): { heights: Float32Array; slopes: Float32Array } {
  const n = Math.round((PROFILE_MAX_Z - PROFILE_MIN_Z) / PROFILE_STEP) + 1;
  const raw = new Float32Array(n);
  const ends: Array<[number, number]> = [];
  let z = 0;
  for (const s of PROFILE) {
    z += s.length;
    ends.push([z, Math.tan(THREE.MathUtils.degToRad(s.angle))]);
  }
  const lastSlope = ends[ends.length - 1][1];
  for (let i = 0; i < n; i++) {
    const zz = PROFILE_MIN_Z + i * PROFILE_STEP;
    let slope = lastSlope;
    if (zz < 0) {
      // Headwall rising behind the start.
      slope = Math.tan(THREE.MathUtils.degToRad(3 + Math.min(32, -zz * 0.35)));
    } else {
      for (const [end, s] of ends) {
        if (zz < end) {
          slope = s;
          break;
        }
      }
    }
    raw[i] = slope;
  }
  // Box-filter the slope so transitions (knuckles, landings) are rounded.
  const win = Math.round(5 / PROFILE_STEP);
  const slopes = new Float32Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += raw[i];
    if (i >= win) acc -= raw[i - win];
    slopes[Math.max(0, i - (win >> 1))] = acc / Math.min(i + 1, win);
  }
  for (let i = n - (win >> 1); i < n; i++) slopes[i] = raw[i];
  const heights = new Float32Array(n);
  // Height at z = 0 is 0; integrate both directions.
  const i0 = Math.round(-PROFILE_MIN_Z / PROFILE_STEP);
  heights[i0] = 0;
  for (let i = i0 + 1; i < n; i++) heights[i] = heights[i - 1] - slopes[i - 1] * PROFILE_STEP;
  for (let i = i0 - 1; i >= 0; i--) heights[i] = heights[i + 1] + slopes[i] * PROFILE_STEP;
  return { heights, slopes };
}
