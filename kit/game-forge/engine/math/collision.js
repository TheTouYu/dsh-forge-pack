export function circleOverlap(ax, ay, ar, bx, by, br) {
  const dx = bx - ax;
  const dy = by - ay;
  const radius = ar + br;
  return dx * dx + dy * dy <= radius * radius;
}

export function circlePoint(cx, cy, radius, px, py) {
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= radius * radius;
}

export function rectPoint(x, y, w, h, px, py) {
  return px >= x && px <= x + w && py >= y && py <= y + h;
}

export function nearest(x, y, list, radius = Infinity) {
  let best = null;
  let bestDistance = radius * radius;
  for (const item of list) {
    if (!item) continue;
    const dx = item.x - x;
    const dy = item.y - y;
    const d = dx * dx + dy * dy;
    if (d <= bestDistance) {
      bestDistance = d;
      best = item;
    }
  }
  return best;
}
