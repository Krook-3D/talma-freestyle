import * as THREE from 'three';

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** One 3 m x 3 m facade tile: plaster with a window. */
export function makeFacadeTexture(): THREE.CanvasTexture {
  return canvasTexture(256, (g, s) => {
    g.fillStyle = '#b98a6a';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 900; i++) {
      const c = 150 + Math.random() * 50;
      g.fillStyle = `rgba(${c},${c * 0.75},${c * 0.6},0.25)`;
      g.fillRect(Math.random() * s, Math.random() * s, 3, 3);
    }
    // Window with frame and sill.
    g.fillStyle = '#e8dccb';
    g.fillRect(s * 0.28, s * 0.2, s * 0.44, s * 0.55);
    const lit = Math.random() < 0.3;
    const grad = g.createLinearGradient(0, s * 0.22, 0, s * 0.73);
    grad.addColorStop(0, lit ? '#ffd58a' : '#41556b');
    grad.addColorStop(1, lit ? '#f2a64a' : '#1d2836');
    g.fillStyle = grad;
    g.fillRect(s * 0.31, s * 0.23, s * 0.38, s * 0.49);
    g.fillStyle = '#e8dccb';
    g.fillRect(s * 0.49, s * 0.23, s * 0.02, s * 0.49);
    g.fillRect(s * 0.25, s * 0.75, s * 0.5, s * 0.04);
  });
}

/** Tar-and-gravel roof surface. */
export function makeRoofTexture(): THREE.CanvasTexture {
  return canvasTexture(256, (g, s) => {
    g.fillStyle = '#5d5a57';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 5000; i++) {
      const c = 70 + Math.random() * 60;
      g.fillStyle = `rgb(${c},${c * 0.97},${c * 0.93})`;
      g.fillRect(Math.random() * s, Math.random() * s, 2, 2);
    }
    g.strokeStyle = 'rgba(30,30,30,0.35)';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, s / 2);
    g.lineTo(s, s / 2);
    g.stroke();
  });
}
