// Export for the SVG-based editors: clone the live <svg>'s content layer,
// frame it on `box`, and make it standalone (CSS variables resolved, blob
// images inlined, editor-only chrome dropped).
const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });

async function buildStandaloneSvg(svgEl, box, pad = 24) {
  const css = getComputedStyle(document.documentElement);
  const w = Math.ceil(box.maxX - box.minX + pad * 2);
  const h = Math.ceil(box.maxY - box.minY + pad * 2);
  const clone = svgEl.cloneNode(true);
  clone.querySelectorAll('[data-noexport]').forEach((n) => n.remove());
  const layer = clone.querySelector('[data-layer]');
  if (layer) layer.setAttribute('transform', `translate(${pad - box.minX} ${pad - box.minY})`);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', w);
  clone.setAttribute('height', h);
  clone.setAttribute('viewBox', `0 0 ${w} ${h}`);
  clone.removeAttribute('class');
  clone.removeAttribute('style');
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', w);
  bg.setAttribute('height', h);
  bg.setAttribute('fill', 'var(--bg-1)');
  clone.insertBefore(bg, clone.firstChild);
  for (const img of Array.from(clone.querySelectorAll('image'))) {
    const href = img.getAttribute('href') || '';
    if (!href.startsWith('blob:')) continue;
    try {
      img.setAttribute('href', await blobToDataUrl(await (await fetch(href)).blob()));
    } catch {
      img.remove();
    }
  }
  const text = new XMLSerializer().serializeToString(clone).replace(/var\((--[\w-]+)(?:,[^)]*)?\)/g, (m, name) => css.getPropertyValue(name).trim() || '#888');
  return { text, width: w, height: h };
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportDiagram(svgEl, box, baseName, format) {
  const { text, width, height } = await buildStandaloneSvg(svgEl, box);
  const svgBlob = new Blob([text], { type: 'image/svg+xml' });
  if (format === 'svg') return download(svgBlob, `${baseName}.svg`);
  const url = URL.createObjectURL(svgBlob);
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error("Couldn't render the image."));
    img.src = url;
  });
  const scale = Math.min(2, 4096 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(url);
  const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error("Couldn't render the image.");
  return download(png, `${baseName}.png`);
}

export { exportDiagram };
