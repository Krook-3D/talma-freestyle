/**
 * Layout data for the Talma Glacier slopestyle course.
 * Coordinates: +z is downhill along the course, x is across, y is up.
 */
export interface ProfileSegment {
  length: number;
  /** Downhill slope in degrees. */
  angle: number;
  label?: string;
}

export interface KickerDef {
  /** z of the lip (end of the takeoff). */
  lipZ: number;
  x: number;
  width: number;
  height: number;
  /** Desired world-space takeoff angle at the lip, degrees. */
  lipAngle: number;
  label: string;
}

export interface GrindDef {
  kind: 'rail' | 'box';
  name: string;
  x: number;
  zStart: number;
  zEnd: number;
  /** Height of the top above the snow. */
  height: number;
  width: number;
  /** Optional sideways offset at the end, for angled features. */
  xEnd?: number;
}

export const COURSE_HALF_WIDTH = 34;

export const PROFILE: ProfileSegment[] = [
  { length: 18, angle: 3, label: 'Start' },
  { length: 52, angle: 17 },
  { length: 95, angle: 9, label: 'Rail garden' },
  { length: 30, angle: 11 },
  { length: 10, angle: 3 },
  { length: 42, angle: 28 },
  { length: 22, angle: 6 },
  { length: 35, angle: 13 },
  { length: 12, angle: 3 },
  { length: 50, angle: 31 },
  { length: 25, angle: 6 },
  { length: 70, angle: 11, label: 'Lower rails' },
  { length: 60, angle: 16 },
  { length: 16, angle: 2 },
  { length: 70, angle: 35, label: 'Big air' },
  { length: 45, angle: 5 },
  { length: 120, angle: 2, label: 'Finish' },
];

export const START_Z = 8;
export const FINISH_Z = 690;

export const KICKERS: KickerDef[] = [
  { lipZ: 195, x: -10, width: 6, height: 1.8, lipAngle: 18, label: 'Small kicker' },
  { lipZ: 195, x: 9, width: 7, height: 2.4, lipAngle: 20, label: 'Medium kicker' },
  { lipZ: 300, x: 0, width: 8, height: 2.8, lipAngle: 20, label: 'Step-down' },
  { lipZ: 512, x: 0, width: 10, height: 3.6, lipAngle: 22, label: 'Big Air' },
];

export const GRINDS: GrindDef[] = [
  { kind: 'box', name: 'Flat Box', x: -12, zStart: 88, zEnd: 108, height: 0.45, width: 0.7 },
  { kind: 'rail', name: 'Flat Rail', x: 0, zStart: 90, zEnd: 112, height: 0.75, width: 0.12 },
  { kind: 'box', name: 'Wide Box', x: 13, zStart: 86, zEnd: 104, height: 0.4, width: 1.0 },
  { kind: 'rail', name: 'Long Rail', x: -7, zStart: 128, zEnd: 156, height: 0.8, width: 0.12 },
  { kind: 'box', name: 'Angled Box', x: 7, zStart: 128, zEnd: 150, height: 0.45, width: 0.7, xEnd: 11 },
  { kind: 'rail', name: 'Down Rail', x: -4, zStart: 400, zEnd: 428, height: 0.85, width: 0.12 },
  { kind: 'box', name: 'Rainbow Box', x: 11, zStart: 398, zEnd: 420, height: 0.5, width: 0.8 },
  { kind: 'rail', name: 'Side Rail', x: -18, zStart: 410, zEnd: 434, height: 0.7, width: 0.12 },
];

/** Natural hits outside the main lines: [x, z, radius, height]. */
export const NATURAL_BUMPS: Array<[number, number, number, number]> = [
  [-27, 55, 6, 1.6],
  [26, 230, 7, 1.8],
  [-26, 350, 6, 1.5],
  [25, 470, 8, 2.0],
  [-25, 600, 7, 1.6],
  [0, 625, 9, 0.9],
];
