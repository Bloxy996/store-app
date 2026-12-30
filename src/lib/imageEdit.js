// Pure geometry and pixel helpers for the image utility. The canvas view
// itself is features/imageutil/ImageUtilityView.jsx; these rules are kept
// here so they can be tested without a browser.

// A drag from `start` to `end`, clamped to an image of `width`x`height`.
// Returns null for a click or a sliver too small to be a useful crop.
function clampRect(start, end, width, height) {
  const x = Math.max(0, Math.min(width, Math.round(Math.min(start.x, end.x))));
  const y = Math.max(0, Math.min(height, Math.round(Math.min(start.y, end.y))));
  const right = Math.max(0, Math.min(width, Math.round(Math.max(start.x, end.x))));
  const bottom = Math.max(0, Math.min(height, Math.round(Math.max(start.y, end.y))));
  const rect = { x, y, width: right - x, height: bottom - y };
  return rect.width >= 3 && rect.height >= 3 ? rect : null;
}

// Paper-to-PDF-style cleanup: stretch midtones away from paper white while
// lifting the page a little. `amount` is a contrast multiplier around 1.
function cleanupChannel(value, amount = 1.35, lift = 18) {
  const v = Math.max(0, Math.min(255, value));
  return Math.max(0, Math.min(255, Math.round((v - 128) * amount + 128 + lift * (v / 255))));
}

// Remove stroke points within `radius` of `at`. The pieces on either side
// become separate strokes rather than drawing a straight line across the
// erased gap; pieces left with fewer than two points are dropped.
function eraseStrokePoints(strokes, at, radius) {
  const r2 = radius * radius;
  return strokes.flatMap((stroke) => {
    if (stroke.dot && stroke.points.length === 1) {
      const p = stroke.points[0];
      return (p.x - at.x) ** 2 + (p.y - at.y) ** 2 <= r2 ? [] : [stroke];
    }
    const pieces = [];
    let piece = [];
    stroke.points.forEach((p) => {
      const inside = (p.x - at.x) ** 2 + (p.y - at.y) ** 2 <= r2;
      if (inside) {
        if (piece.length > 1) pieces.push({ ...stroke, points: piece });
        piece = [];
      } else piece.push(p);
    });
    if (piece.length > 1) pieces.push({ ...stroke, points: piece });
    return pieces;
  });
}

// Apply paper cleanup to an ImageData pixel array in place.
function cleanupPixels(pixels, amount = 1.35, lift = 18) {
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = cleanupChannel(pixels[i], amount, lift);
    pixels[i + 1] = cleanupChannel(pixels[i + 1], amount, lift);
    pixels[i + 2] = cleanupChannel(pixels[i + 2], amount, lift);
  }
}

// File name for an exported edit, preserving the source's base name when it has one.
function editedImageName(sourceName, suffix = 'edited') {
  const base = String(sourceName || 'image').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|#^[\]]+/g, ' ').trim() || 'image';
  return `${base}-${suffix}.png`;
}

export { clampRect, cleanupChannel, cleanupPixels, eraseStrokePoints, editedImageName };
