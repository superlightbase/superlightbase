import test from "node:test";
import assert from "node:assert/strict";
import { schemaTypes, example, fieldType } from "./sdkExample.js";
const products = {
  name: "products",
  app: true,
  columns: [
    { name: "id", type: "integer", nullable: false },
    { name: "category_id", type: "uuid", nullable: true },
    { name: 'odd"name', type: "jsonb", nullable: true },
  ],
};
const options = { order: "id", direction: "desc", limit: "5" };
test("SDK and REST preview share sort and page size", () => {
  const { code, path } = example(
    products,
    "https://example.test",
    options,
    true,
  );
  assert.equal(path, "/rest/v1/products?order=id.desc&limit=5");
  assert(code.includes('.from<Tables["products"]>("products")'));
  assert(code.includes('.order("id", "desc")'));
  assert(code.includes(".limit(5)"));
  assert(code.includes("process.env.SLB_API_KEY"));
});
test("JWT-only tables never suggest an app key", () => {
  const { code, path } = example(
    { ...products, app: false },
    "https://example.test",
    { ...options, order: "" },
    false,
  );
  assert.equal(path, "/rest/v1/products?limit=5");
  assert(!code.includes("SLB_API_KEY"));
  assert(code.includes(".asUser(token)"));
  assert(!code.includes("export type"));
});
test("row types preserve nullable columns and quote identifiers", () => {
  const types = schemaTypes([products]);
  assert(types.includes('"category_id": string | null'));
  assert(types.includes(JSON.stringify('odd"name') + ": unknown"));
  assert.equal(fieldType("numeric(10,2)"), "number");
  assert.equal(fieldType("boolean[]"), "(boolean | null)[]");
  assert.equal(fieldType("timestamp with time zone"), "string");
  assert.equal(fieldType("custom"), "unknown");
});
