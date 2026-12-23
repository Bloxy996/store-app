import { takeScreenshot } from '../src/lib/screenCapture.js';
import '../src/styles/index.css';

// Stands in for the browser's screen picker with a generated desktop, so the
// whole capture path can be tried without sharing a real screen.
const fakeScreen = () => {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 800;
  const ctx = canvas.getContext('2d');
  const wall = ctx.createLinearGradient(0, 0, 1280, 800);
  wall.addColorStop(0, '#182235');
  wall.addColorStop(1, '#314b68');
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, 1280, 800);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (let x = 0; x < 1280; x += 80) ctx.fillRect(x, 0, 1, 800);
  for (let y = 0; y < 800; y += 80) ctx.fillRect(0, y, 1280, 1);

  ctx.fillStyle = '#eef2f6';
  ctx.fillRect(170, 105, 760, 520);
  ctx.fillStyle = '#29313e';
  ctx.fillRect(170, 105, 760, 42);
  ctx.fillStyle = '#fff';
  ctx.font = '20px system-ui';
  ctx.fillText('Quarterly planning — document', 194, 134);
  ctx.fillStyle = '#2f3948';
  ctx.font = '28px system-ui';
  ctx.fillText('Launch checklist', 210, 195);
  ctx.font = '18px system-ui';
  ['Draft release notes', 'Confirm migration window', 'Prepare support macros', 'Screenshot the important part'].forEach((line, i) => {
    ctx.fillText(`✓  ${line}`, 220, 250 + i * 48);
  });
  ctx.fillStyle = '#e8eef5';
  ctx.fillRect(970, 145, 230, 360);
  ctx.fillStyle = '#4d647d';
  ctx.fillRect(995, 175, 180, 120);
  ctx.fillStyle = '#263241';
  ctx.font = '17px system-ui';
  ctx.fillText('Reference image', 995, 330);
  ctx.fillText('Drag around only', 995, 378);
  ctx.fillText('what matters.', 995, 406);

  ctx.fillStyle = '#101820';
  ctx.fillRect(0, 756, 1280, 44);
  ctx.fillStyle = '#f7fbff';
  ctx.font = '16px system-ui';
  ctx.fillText('Generated demo screen', 18, 784);
  return canvas.captureStream(5);
};

navigator.mediaDevices.getDisplayMedia = async () => fakeScreen();

const root = document.getElementById('root');
root.innerHTML = `
  <main class="shot-demo">
    <h1>Square-selected spark screenshots</h1>
    <p>This demo uses a generated desktop in place of the browser picker. Start a capture, drag a rectangle on the frozen screen, and the cropped PNG appears below.</p>
    <button class="ui-btn" type="button">Capture screenshot</button>
    <section aria-live="polite"></section>
  </main>`;
const style = document.createElement('style');
style.textContent = `
  .shot-demo { max-width: 720px; margin: 0 auto; padding: 44px 20px; color: var(--text-normal); font-family: system-ui, sans-serif; }
  .shot-demo p { color: var(--text-muted); line-height: 1.45; }
  .shot-demo section { margin-top: 24px; }
  .shot-demo img { max-width: 100%; border: 1px solid var(--border); border-radius: var(--radius-sm); display: block; }
`;
document.head.appendChild(style);

const button = root.querySelector('button');
const result = root.querySelector('section');
button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    const file = await takeScreenshot();
    result.replaceChildren();
    if (!file) {
      result.textContent = 'Capture cancelled.';
      return;
    }
    const img = document.createElement('img');
    img.alt = 'Cropped screenshot result';
    img.src = URL.createObjectURL(file);
    const caption = document.createElement('p');
    img.decode().then(() => {
      caption.textContent = `${file.name} — ${img.naturalWidth} × ${img.naturalHeight}`;
    });
    result.append(img, caption);
  } finally {
    button.disabled = false;
  }
});
