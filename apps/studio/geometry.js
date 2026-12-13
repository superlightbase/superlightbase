export const width = 248,
  header = 44,
  row = 34;
export const height = (t) => header + row * t.columns.length;
export const clamp = (z) => Math.min(2, Math.max(0.08, z));

// Keep neighbors close, even in cyclic graphs. Unrelated tables come last.
export function arrange(tables, links, compact = false) {
  const byName = new Map(tables.map((t) => [t.name, t]));
  const neighbors = new Map(tables.map((t) => [t.name, new Set()]));
  const parents = new Set();
  for (const { from, to } of links) {
    if (from === to || !byName.has(from) || !byName.has(to)) continue;
    parents.add(to);
    neighbors.get(to).add(from);
    neighbors.get(from).add(to);
  }
  const order = [],
    seen = new Set();
  for (const name of [...parents, ...byName.keys()]) {
    if (seen.has(name)) continue;
    const queue = [name];
    seen.add(name);
    for (const n of queue) {
      order.push(byName.get(n));
      for (const next of neighbors.get(n)) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
  }
  const count = compact
    ? 1
    : Math.max(2, Math.ceil(Math.sqrt(order.length * 1.4)));
  const positions = new Map();
  let y = 0;
  for (let i = 0; i < order.length; i += count) {
    const batch = order.slice(i, i + count);
    const tallest = Math.max(...batch.map(height));
    batch.forEach((t, j) =>
      positions.set(t.name, {
        x: j * (width + 104),
        y: y + (tallest - height(t)) / 2,
      }),
    );
    y += tallest + 58;
  }
  return positions;
}

export function frame(tables, positions, size) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const t of tables) {
    const { x, y } = positions.get(t.name);
    left = Math.min(x, left);
    top = Math.min(y, top);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height(t));
  }
  const zoom = Math.min(
    1.12,
    clamp(
      Math.min((size.w - 90) / (right - left), (size.h - 54) / (bottom - top)),
    ),
  );
  return {
    x: (size.w - (left + right) * zoom) / 2,
    y: (size.h - (top + bottom) * zoom) / 2,
    zoom,
  };
}

export function zoomAt(camera, point, target) {
  const zoom = clamp(target);
  return {
    zoom,
    x: point.x - ((point.x - camera.x) * zoom) / camera.zoom,
    y: point.y - ((point.y - camera.y) * zoom) / camera.zoom,
  };
}

// The two ends follow their column centers when a card changes sides.
export function connector(source, target, sourceIndex, targetIndex, lane = 0) {
  const dx = target.x - source.x;
  const sameSide = Math.abs(dx) < width + 24;
  const side = sameSide ? 1 : Math.sign(dx);
  const a = source.x + (side === 1 ? width : 0);
  const b = target.x + (sameSide || side === -1 ? width : 0);
  const y = source.y + header + (sourceIndex + 0.5) * row;
  const z = target.y + header + (targetIndex + 0.5) * row;
  const bend = Math.max(30, Math.abs(a - b) * 0.55);
  const outer = Math.max(a, b) + 34 + lane * 9;
  const start = a + side * 6;
  const endSide = sameSide ? 1 : -side;
  const end = b + endSide * 10;
  const controls = sameSide
    ? [outer, y === z ? y - 34 : y, outer, y === z ? z + 34 : z]
    : [a + side * bend, y, b - side * bend, z];
  const d = `M ${start} ${y} C ${controls.join(" ")} ${end} ${z}`;
  const arrow = `${b + endSide * 2},${z} ${end + endSide * 2},${z - 5} ${end + endSide * 2},${z + 5}`;
  return { a, b, y, z, d, start, arrow };
}
