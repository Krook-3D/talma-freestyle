import type { Bindings } from '../../core/Input';

export const PARKOUR_BINDINGS: Bindings = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  slide: ['KeyC', 'ControlLeft'],
  flip: ['KeyF'],
  lookLeft: ['ArrowLeft'],
  lookRight: ['ArrowRight'],
  lookUp: ['ArrowUp'],
  lookDown: ['ArrowDown'],
  checkpoint: ['KeyQ'],
  restart: ['KeyR'],
  help: ['KeyH'],
  menu: ['Escape'],
  confirm: ['Enter'],
};

export const PARKOUR_HELP_HTML = `
<h3>Controls</h3>
<div class="keys">
  <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span><span>Run (relative to the camera)</span>
  <span>Mouse / <kbd>←</kbd><kbd>→</kbd></span><span>Look around (click the game to lock the mouse)</span>
  <span><kbd>Shift</kbd></span><span>Sprint</span>
  <span><kbd>Space</kbd></span><span>Jump · wall jump · climb up from a ledge</span>
  <span><kbd>C</kbd></span><span>Slide · hold when landing from high up to roll · drop from a ledge</span>
  <span><kbd>F</kbd></span><span>Flip (in the air, right after takeoff)</span>
  <span><kbd>Q</kbd></span><span>Back to last checkpoint</span>
  <span><kbd>R</kbd></span><span>Restart run</span>
</div>
<p>Run fast at low obstacles to vault. Jump alongside a wall to wall-run, or into a wall to run up it and grab the ledge. Edges are open: step too far and you slip off the roof. Chain moves without stopping to build flow.</p>`;
