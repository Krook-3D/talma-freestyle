/**
 * Generic DOM HUD shared by all modes. Modes push text into named slots;
 * the HUD does not know anything about skiing or parkour.
 */
export interface ResultRow {
  label: string;
  value: string;
}

export interface MenuItem {
  title: string;
  subtitle: string;
  enabled: boolean;
  onSelect: () => void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  parent?.appendChild(e);
  return e;
}

export class Hud {
  private root: HTMLElement;
  private hudLayer: HTMLElement;
  private score: HTMLElement;
  private stats: HTMLElement;
  private live: HTMLElement;
  private combo: HTMLElement;
  private comboBar: HTMLElement;
  private comboText: HTMLElement;
  private flashBox: HTMLElement;
  private meter: HTMLElement;
  private meterNeedle: HTMLElement;
  private help: HTMLElement;
  private overlay: HTMLElement;
  private progress: HTMLElement;
  private progressFill: HTMLElement;
  private flashTimer = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    this.hudLayer = el('div', 'hud hidden', root);
    const top = el('div', 'hud-top', this.hudLayer);
    this.score = el('div', 'hud-score', top);
    this.stats = el('div', 'hud-stats', top);
    this.progress = el('div', 'hud-progress', this.hudLayer);
    this.progressFill = el('div', 'hud-progress-fill', this.progress);
    this.live = el('div', 'hud-live', this.hudLayer);
    this.flashBox = el('div', 'hud-flash', this.hudLayer);
    this.combo = el('div', 'hud-combo', this.hudLayer);
    this.comboText = el('div', 'hud-combo-text', this.combo);
    const bar = el('div', 'hud-combo-bar', this.combo);
    this.comboBar = el('div', 'hud-combo-bar-fill', bar);
    this.meter = el('div', 'hud-meter hidden', this.hudLayer);
    this.meterNeedle = el('div', 'hud-meter-needle', this.meter);
    this.help = el('div', 'hud-help hidden', this.hudLayer);
    el('div', 'hud-hint', this.hudLayer).textContent = 'H: controls · R: restart · Esc: menu';
    this.overlay = el('div', 'overlay hidden', root);
  }

  show(visible: boolean): void {
    this.hudLayer.classList.toggle('hidden', !visible);
  }

  setScore(score: number): void {
    this.score.textContent = score.toLocaleString('en-US');
  }

  setStats(lines: string[]): void {
    this.stats.innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
  }

  setProgress(t: number): void {
    this.progressFill.style.width = `${Math.max(0, Math.min(1, t)) * 100}%`;
  }

  /** Trick being performed right now (in the air, on a rail). */
  setLive(text: string): void {
    this.live.textContent = text;
    this.live.classList.toggle('visible', text.length > 0);
  }

  /** Combo chain text and remaining chain window (0..1). */
  setCombo(text: string, windowFraction: number): void {
    this.comboText.innerHTML = text;
    this.combo.classList.toggle('visible', text.length > 0);
    this.comboBar.style.width = `${Math.max(0, Math.min(1, windowFraction)) * 100}%`;
  }

  flash(text: string, kind: 'good' | 'great' | 'bad' | 'info' = 'info', seconds = 1.4): void {
    this.flashBox.textContent = text;
    this.flashBox.className = `hud-flash visible ${kind}`;
    this.flashTimer = seconds;
  }

  /** Balance meter, -1..1, or null to hide. */
  setMeter(value: number | null): void {
    this.meter.classList.toggle('hidden', value === null);
    if (value !== null) this.meterNeedle.style.left = `${50 + Math.max(-1, Math.min(1, value)) * 50}%`;
  }

  setHelp(html: string): void {
    this.help.innerHTML = html;
  }

  toggleHelp(force?: boolean): void {
    this.help.classList.toggle('hidden', force === undefined ? undefined : !force);
  }

  update(dt: number): void {
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.flashBox.classList.remove('visible');
    }
  }

  showResults(title: string, rows: ResultRow[], actions: Array<{ label: string; key: string; onSelect: () => void }>): void {
    this.overlay.innerHTML = '';
    const panel = el('div', 'panel results', this.overlay);
    el('h2', '', panel).textContent = title;
    const table = el('div', 'result-rows', panel);
    for (const r of rows) {
      const row = el('div', 'result-row', table);
      el('span', '', row).textContent = r.label;
      el('strong', '', row).textContent = r.value;
    }
    const buttons = el('div', 'buttons', panel);
    for (const a of actions) {
      const b = el('button', 'btn', buttons);
      b.innerHTML = `${a.label} <kbd>${a.key}</kbd>`;
      b.onclick = a.onSelect;
    }
    this.overlay.classList.remove('hidden');
  }

  showMenu(title: string, tagline: string, items: MenuItem[], footer: string): void {
    this.overlay.innerHTML = '';
    const panel = el('div', 'panel menu', this.overlay);
    el('div', 'menu-kicker', panel).textContent = 'Talma Freestyle';
    el('h1', '', panel).textContent = title;
    el('p', 'menu-tagline', panel).textContent = tagline;
    const list = el('div', 'menu-items', panel);
    for (const item of items) {
      const b = el('button', `menu-item${item.enabled ? '' : ' locked'}`, list);
      b.disabled = !item.enabled;
      b.innerHTML = `<span class="mi-title">${item.title}</span><span class="mi-sub">${item.subtitle}</span>`;
      b.onclick = item.onSelect;
    }
    el('div', 'menu-footer', panel).innerHTML = footer;
    this.overlay.classList.remove('hidden');
  }

  hideOverlay(): void {
    this.overlay.classList.add('hidden');
    this.overlay.innerHTML = '';
  }

  get overlayVisible(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  get element(): HTMLElement {
    return this.root;
  }
}
