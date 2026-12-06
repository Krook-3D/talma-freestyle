/**
 * Mode-agnostic combo scoring. A mode reports tricks as they happen; tricks
 * chained without a break form a combo whose total is multiplied by the
 * number of tricks. A combo is banked when the chain window expires and lost
 * on a bail.
 */
export interface ScoredTrick {
  name: string;
  points: number;
}

export interface ComboResult {
  tricks: ScoredTrick[];
  base: number;
  multiplier: number;
  total: number;
}

export class ComboScorer {
  score = 0;
  bestCombo: ComboResult | null = null;
  bestTrick: ScoredTrick | null = null;
  private tricks: ScoredTrick[] = [];
  private window = 0;

  onBank: (r: ComboResult) => void = () => {};
  onLose: (r: ComboResult) => void = () => {};

  constructor(private chainWindow = 1.4, private maxMultiplier = 10) {}

  get active(): boolean {
    return this.tricks.length > 0;
  }

  get current(): ComboResult {
    const base = this.tricks.reduce((s, t) => s + t.points, 0);
    const multiplier = Math.min(this.tricks.length, this.maxMultiplier);
    return { tricks: [...this.tricks], base, multiplier, total: Math.round(base * Math.max(1, multiplier)) };
  }

  /** Seconds left before the combo is banked (only ticking while "open"). */
  get windowLeft(): number {
    return this.window;
  }

  add(trick: ScoredTrick): void {
    this.tricks.push(trick);
    if (!this.bestTrick || trick.points > this.bestTrick.points) this.bestTrick = trick;
    this.window = this.chainWindow;
  }

  /** Scale the most recent trick (e.g. landing quality). */
  scaleLast(factor: number): void {
    const last = this.tricks[this.tricks.length - 1];
    if (last) last.points = Math.round(last.points * factor);
  }

  /** Keep the chain open, e.g. while airborne or grinding. */
  hold(): void {
    if (this.tricks.length) this.window = this.chainWindow;
  }

  /** Tick the window while the player is just riding. */
  tick(dt: number): void {
    if (!this.tricks.length) return;
    this.window -= dt;
    if (this.window <= 0) this.bank();
  }

  bank(): void {
    if (!this.tricks.length) return;
    const r = this.current;
    this.score += r.total;
    if (!this.bestCombo || r.total > this.bestCombo.total) this.bestCombo = r;
    this.tricks = [];
    this.onBank(r);
  }

  lose(): void {
    if (!this.tricks.length) return;
    const r = this.current;
    this.tricks = [];
    this.onLose(r);
  }

  reset(): void {
    this.score = 0;
    this.tricks = [];
    this.bestCombo = null;
    this.bestTrick = null;
  }
}
