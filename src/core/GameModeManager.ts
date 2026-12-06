import type { GameContext, GameMode } from './GameMode';

export type GameModeFactory = () => GameMode;

export interface ModeEntry {
  id: string;
  title: string;
  subtitle: string;
  available: boolean;
  create?: GameModeFactory;
}

/** Registers modes and switches between them. */
export class GameModeManager {
  private entries: ModeEntry[] = [];
  private current: GameMode | null = null;

  constructor(private ctx: GameContext) {}

  register(entry: ModeEntry): void {
    this.entries.push(entry);
  }

  list(): readonly ModeEntry[] {
    return this.entries;
  }

  get active(): GameMode | null {
    return this.current;
  }

  start(id: string): void {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry?.available || !entry.create) return;
    this.stop();
    this.current = entry.create();
    this.current.enter(this.ctx);
  }

  stop(): void {
    this.current?.exit();
    this.current = null;
  }
}
