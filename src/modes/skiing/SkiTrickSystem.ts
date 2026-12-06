import type { ComboScorer, ScoredTrick } from '../../shared/scoring/ComboScorer';
import type { AirReport, GrabType, GrindReport, GrindStyle, LandingReport } from './SkiingController';
import type { GrindFeature } from './SkiTerrain';

const GRAB_POINTS = 120;
const MIN_GRAB_TIME = 0.25;
const FLIP_WORDS = ['', '', 'Double', 'Triple', 'Quad'];

/** Spin rounded to the nearest 180 degrees. */
export function spinDegrees(spinRad: number): number {
  return Math.round(Math.abs(spinRad) / Math.PI) * 180;
}

export function flipCount(flipRad: number): number {
  return Math.round(Math.abs(flipRad) / (Math.PI * 2));
}

function mainGrab(grabs: Map<GrabType, number>): [GrabType, number] | null {
  let best: [GrabType, number] | null = null;
  for (const [g, t] of grabs) if (t >= MIN_GRAB_TIME && (!best || t > best[1])) best = [g, t];
  return best;
}

/**
 * Turns raw rotation/grab data into named freestyle tricks with points, e.g.
 * "Switch Double Cork 1080 Japan". Skiing-specific; feeds the shared
 * ComboScorer.
 */
export function describeAir(air: AirReport): ScoredTrick | null {
  const spin = spinDegrees(air.spin);
  const flips = flipCount(air.flip);
  const grab = mainGrab(air.grabs);
  const parts: string[] = [];
  let points = 0;

  if (air.switchTakeoff && (spin > 0 || flips > 0)) parts.push('Switch');

  if (flips > 0 && spin >= 360) {
    parts.push(flips > 1 ? `${FLIP_WORDS[flips] ?? flips + 'x'} Cork` : 'Cork');
    parts.push(String(spin));
  } else if (flips > 0) {
    const kind = air.flip > 0 ? 'Backflip' : 'Frontflip';
    parts.push(flips > 1 ? `${FLIP_WORDS[flips] ?? flips + 'x'} ${kind}` : kind);
    if (spin > 0) parts.push(String(spin));
  } else if (spin > 0) {
    parts.push(`${air.spin > 0 ? 'Left' : 'Right'} ${spin}`);
  }

  if (spin > 0) points += Math.pow(spin / 180, 1.35) * 140;
  if (flips > 0) points += flips * flips * 350 + flips * 250;
  if (spin > 0 && flips > 0) points *= 1.25;
  if (air.switchTakeoff && (spin > 0 || flips > 0)) points *= 1.2;

  if (grab) {
    parts.push(grab[0]);
    points += GRAB_POINTS + Math.min(grab[1], 1.5) * 160;
    if (air.grabs.size > 1) points += 80; // tweaked multiple grabs
  }

  if (!parts.length) {
    if (air.airtime < 1.4) return null;
    parts.push(air.airtime > 2.6 ? 'Huge Air' : 'Big Air');
  }
  points += air.airtime * 40;
  return { name: parts.join(' '), points: Math.round(points / 10) * 10 };
}

export function describeGrind(r: GrindReport): ScoredTrick {
  const base = r.feature.kind === 'rail' ? 150 : 100;
  const styleMult = r.style === 'Slide' ? 1.5 : r.style === 'Switch 50-50' ? 1.3 : 1;
  const points = (base + r.time * 140 + r.distance * 8) * styleMult;
  return { name: `${r.feature.name} ${r.style}`, points: Math.round(points / 10) * 10 };
}

/** Live label while a trick is in progress. */
export function liveAirLabel(spinRad: number, flipRad: number, grab: GrabType | null, switchTakeoff: boolean): string {
  const s = Math.floor(Math.abs(spinRad) / Math.PI) * 180;
  const f = Math.floor(Math.abs(flipRad) / (Math.PI * 2) + 0.25);
  const parts: string[] = [];
  if (switchTakeoff && (s || f)) parts.push('Switch');
  if (f > 0) parts.push(f > 1 ? `${FLIP_WORDS[f] ?? f + 'x'} ${flipRad > 0 ? 'Back' : 'Front'}` : flipRad > 0 ? 'Backflip' : 'Frontflip');
  if (s > 0) parts.push(String(s));
  if (grab) parts.push(grab);
  return parts.join(' ');
}

export function liveGrindLabel(feature: GrindFeature, style: GrindStyle): string {
  return `${feature.name} ${style}`;
}

export class SkiTrickSystem {
  constructor(private combo: ComboScorer) {}

  onLanding(r: LandingReport): { trick: ScoredTrick | null; quality: string } {
    const trick = describeAir(r.air);
    if (trick) {
      this.combo.add(trick);
      if (r.quality === 'perfect') this.combo.scaleLast(1.2);
      else if (r.quality === 'sketchy') this.combo.scaleLast(0.6);
    } else {
      this.combo.hold();
    }
    return { trick, quality: r.quality };
  }

  /** Air before hopping onto a rail counts as its own trick (e.g. "Left 180"). */
  onGrindStart(airBefore: AirReport | null): ScoredTrick | null {
    if (!airBefore) return null;
    const trick = describeAir(airBefore);
    if (trick) this.combo.add(trick);
    return trick;
  }

  onGrindEnd(r: GrindReport): ScoredTrick | null {
    if (r.bailed) {
      this.combo.lose();
      return null;
    }
    const trick = describeGrind(r);
    this.combo.add(trick);
    return trick;
  }

  onCrash(): void {
    this.combo.lose();
  }
}
