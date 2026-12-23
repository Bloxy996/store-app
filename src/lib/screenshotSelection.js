// Geometry for the frozen-frame screenshot crop. Kept apart from the DOM so
// the coordinate mapping is directly testable.

// A drag in either direction, in viewport pixels.
function normalizeDragRect(start, end) {
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  return {
    x: left,
    y: top,
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

// Where a source image sits inside a viewport-sized element using
// object-fit: contain, including any letterboxing.
function containedImageRect(viewportWidth, viewportHeight, sourceWidth, sourceHeight) {
  if (!viewportWidth || !viewportHeight || !sourceWidth || !sourceHeight) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const scale = Math.min(viewportWidth / sourceWidth, viewportHeight / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return {
    x: (viewportWidth - width) / 2,
    y: (viewportHeight - height) / 2,
    width,
    height,
  };
}

const intersect = (rect, bounds) => {
  const x1 = Math.max(rect.x, bounds.x);
  const y1 = Math.max(rect.y, bounds.y);
  const x2 = Math.min(rect.x + rect.width, bounds.x + bounds.width);
  const y2 = Math.min(rect.y + rect.height, bounds.y + bounds.height);
  return x2 > x1 && y2 > y1 ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : null;
};

// A viewport-space drag on the object-fit: contain frame, as integer pixels
// of the captured frame. null when the drag misses the picture entirely.
function viewportToSourceRect(rect, viewportWidth, viewportHeight, sourceWidth, sourceHeight) {
  const frame = containedImageRect(viewportWidth, viewportHeight, sourceWidth, sourceHeight);
  const inside = intersect(rect, frame);
  if (!inside || !frame.width || !frame.height) return null;
  const sx = (inside.x - frame.x) / frame.width * sourceWidth;
  const sy = (inside.y - frame.y) / frame.height * sourceHeight;
  const sx2 = (inside.x + inside.width - frame.x) / frame.width * sourceWidth;
  const sy2 = (inside.y + inside.height - frame.y) / frame.height * sourceHeight;
  const x = Math.max(0, Math.floor(sx));
  const y = Math.max(0, Math.floor(sy));
  const right = Math.min(sourceWidth, Math.ceil(sx2));
  const bottom = Math.min(sourceHeight, Math.ceil(sy2));
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

export { normalizeDragRect, containedImageRect, viewportToSourceRect };
