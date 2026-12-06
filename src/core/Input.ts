/**
 * Action-based keyboard input. Game modes register their own bindings
 * (action name -> list of KeyboardEvent.code values), so controls stay
 * configurable and each mode can use a different layout.
 */
export type Bindings = Record<string, string[]>;

export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  private bindings: Bindings = {};
  private listeners: Array<(code: string) => void> = [];

  constructor(target: Window = window) {
    target.addEventListener('keydown', (e) => {
      if (this.isBoundCode(e.code)) e.preventDefault();
      if (!e.repeat) {
        this.pressed.add(e.code);
        this.listeners.forEach((l) => l(e.code));
      }
      this.down.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.down.delete(e.code));
    target.addEventListener('blur', () => this.down.clear());
  }

  setBindings(bindings: Bindings): void {
    this.bindings = bindings;
  }

  /** Called for every fresh key press (used e.g. to unlock audio). */
  onAnyKey(listener: (code: string) => void): void {
    this.listeners.push(listener);
  }

  isDown(action: string): boolean {
    return (this.bindings[action] ?? []).some((c) => this.down.has(c));
  }

  wasPressed(action: string): boolean {
    return (this.bindings[action] ?? []).some((c) => this.pressed.has(c));
  }

  /** -1..1 axis from two actions. */
  axis(negative: string, positive: string): number {
    return (this.isDown(positive) ? 1 : 0) - (this.isDown(negative) ? 1 : 0);
  }

  /** Clear per-frame "pressed" state. Call once at the end of each frame. */
  endFrame(): void {
    this.pressed.clear();
  }

  private isBoundCode(code: string): boolean {
    for (const codes of Object.values(this.bindings)) if (codes.includes(code)) return true;
    return false;
  }
}
