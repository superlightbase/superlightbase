import test from "node:test";
import assert from "node:assert/strict";
import { changes, identity, parseRows } from "./row.js";
const columns = [
  { name: "tenant", primary: true, type: "text" },
  { name: "id", primary: true, type: "bigint" },
  { name: "title", type: "text" },
  { name: "qty", type: "integer" },
  { name: "stamp", generated: true },
];
const row = { tenant: "A+&=#?", id: "9007199254740993", title: null, qty: 4 };
test("filters encode all primary key components without rounding", () => {
  const query = new URLSearchParams(identity(columns, row).query);
  assert.deepEqual(
    [...query],
    [
      ["tenant", "eq.A+&=#?"],
      ["id", "eq.9007199254740993"],
    ],
  );
  for (const id of [undefined, {}, 9007199254740992])
    assert.equal(identity(columns, { ...row, id }), null);
  assert.equal(identity([], row), null);
});
test("only edited non-key values are sent, preserving NULL and empty text", () => {
  const edit = (fields) =>
    changes(columns, row, new Map(Object.entries(fields)));
  assert.deepEqual(
    edit({ title: "", qty: "4", tenant: "new", id: "31", stamp: 1 }),
    { title: "" },
  );
  assert.deepEqual(edit({ title: null, qty: null }), { qty: null });
  assert.deepEqual(edit({}), {});
});

test("preserve bigint filters and numeric values within JSON", () => {
  const [record] = parseRows('[{"id":9007199254740993,"meta":{"count":2}}]');
  assert.equal(JSON.stringify(record.meta), '{"count":2}');
  if (JSON.rawJSON) assert.equal(record.id, "9007199254740993");
  else
    assert.equal(
      identity([{ name: "id", primary: true, type: "bigint" }], record),
      null,
    );
});
