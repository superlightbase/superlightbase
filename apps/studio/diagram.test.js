import test from "node:test";
import assert from "node:assert/strict";
import { arrange, frame, connector, zoomAt, width, height } from "./geometry.js";
const tables = ["a", "b", "c", "__proto__"].map((name, i) => ({
  name,
  columns: Array(i + 2),
}));
const links = [
  { from: "b", to: "a" },
  { from: "a", to: "b" },
  { from: "b", to: "b" },
];
test("arrange places cycles, self-links and disconnected tables once without overlap", () => {
  for (const compact of [false, true]) {
    const map = arrange(tables, links, compact);
    assert.equal(map.size, tables.length);
    const { x, y, zoom } = frame(tables, map, { w: 710, h: 420 });
    for (const table of tables) {
      const p = map.get(table.name);
      assert(x + p.x * zoom >= 0 && x + (p.x + width) * zoom <= 710);
      assert(y + p.y * zoom >= 0 && y + (p.y + height(table)) * zoom <= 420);
      for (const t of tables.filter((v) => v !== table)) {
        const q = map.get(t.name);
        assert(
          Math.abs(p.x - q.x) >= width ||
            p.y + height(table) <= q.y ||
            q.y + height(t) <= p.y,
        );
      }
    }
  }
});
test("zoom preserves the cursor and edges switch sides", () => {
  const anchor = { x: 40, y: 90 };
  assert.deepEqual(zoomAt({ x: 10, y: 20, zoom: 1 }, anchor, 2), {
    x: -20,
    y: -50,
    zoom: 2,
  });
  const p = { x: 0, y: 0 },
    q = { x: 360, y: 0 };
  assert.equal(connector(p, q, 0, 1).a, width);
  assert.equal(connector(q, p, 1, 0).a, 360);
  assert.equal(connector(p, q, 0, 1).z, connector(q, p, 1, 0).y);
  assert.notEqual(connector(p, p, 1, 1).d, connector(p, p, 1, 0).d);
});
