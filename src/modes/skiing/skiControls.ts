import type { Bindings } from '../../core/Input';

/** Default keyboard layout for Freestyle Skiing (easy to rebind later). */
export const SKI_BINDINGS: Bindings = {
  tuck: ['KeyW'],
  brake: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  jump: ['Space'],
  spinLeft: ['ArrowLeft'],
  spinRight: ['ArrowRight'],
  flipFront: ['ArrowUp'],
  flipBack: ['ArrowDown'],
  boost: ['ShiftLeft', 'ShiftRight'],
  grabMute: ['KeyJ'],
  grabSafety: ['KeyK'],
  grabJapan: ['KeyL'],
  grabTail: ['KeyI'],
  restart: ['KeyR'],
  help: ['KeyH'],
  menu: ['Escape'],
  confirm: ['Enter'],
};

export const SKI_HELP_HTML = `
<h3>Controls</h3>
<div class="keys">
  <span><kbd>A</kbd><kbd>D</kbd></span><span>Carve left / right</span>
  <span><kbd>W</kbd></span><span>Tuck (more speed)</span>
  <span><kbd>S</kbd></span><span>Brake / skid</span>
  <span><kbd>Shift</kbd></span><span>Skate push on flats</span>
  <span><kbd>Space</kbd></span><span>Jump / pop (time it at the lip), hop off rails</span>
  <span><kbd>←</kbd><kbd>→</kbd></span><span>Spin in the air · balance on rails</span>
  <span><kbd>↓</kbd><kbd>↑</kbd></span><span>Backflip / frontflip</span>
  <span><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd><kbd>I</kbd></span><span>Mute / Safety / Japan / Tail grab</span>
  <span><kbd>R</kbd></span><span>Restart run</span>
  <span><kbd>H</kbd></span><span>Toggle this panel</span>
</div>
<p>Land with skis pointing forward or backward (switch) and level. Chain tricks within a moment of landing to build the multiplier. Crashing or bailing a rail loses the combo.</p>`;
