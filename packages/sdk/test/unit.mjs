import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient, SuperlightbaseError } from "@superlightbase/sdk";
const origin = "https://example.test";
const client = createClient(origin, "secret");
const table = client.from("products");
test("immutable queries encode values, preserve duplicate filters and sort order", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json([]),
  );
  const base = table.select("*").gte("stock", 1);
  await base
    .lt("stock", 5)
    .ilike("name", "%a&+?#")
    .order("stock", "desc")
    .order("name")
    .limit(2);
  await base;
  assert.equal(
    fetch.mock.calls[0].arguments[0],
    origin +
      "/rest/v1/products?stock=gte.1&stock=lt.5&name=ilike.%25a%26%2B%3F%23&order=stock.desc%2Cname.asc&limit=2",
  );
  assert.equal(
    fetch.mock.calls[1].arguments[0],
    origin + "/rest/v1/products?stock=gte.1",
  );
});
test("writes require equality and execute once per query", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({}),
  );
  await assert.rejects(table.delete().execute(), TypeError);
  const query = table.update({ stock: 1 }).eq("id", 2);
  await Promise.all([query, query]);
  assert.equal(fetch.mock.callCount(), 1);
});
test("invalid input stays local", async () => {
  assert.throws(() => createClient("https://user@example.test"));
  assert.throws(() => client.from("../admin"));
  assert.throws(() => client.asUser(""));
  assert.throws(() => table.select().limit(101));
  assert.throws(() => table.select().eq("id", undefined));
  assert.throws(() => createClient(origin).storage.from("files"));
  await assert.rejects(
    client.storage.from("files").upload("bad", new Uint8Array()),
    RangeError,
  );
});
test("JWT errors never trigger application fallback", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { error: "quota" },
      { status: 429, headers: { "Retry-After": "12" } },
    ),
  );
  const user = client.asUser("jwt");
  await assert.rejects(
    user.from("notes").select().execute(),
    (e) =>
      e instanceof SuperlightbaseError &&
      e.status === 429 &&
      e.retryAfter === "12",
  );
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, origin + "/rest/v1/notes");
  assert.equal(init.headers.get("Authorization"), "Bearer jwt");
  assert.equal(init.redirect, "error");
  assert(!JSON.stringify(client).includes("secret"));
});
test("failed refresh clears pending state and uses no bearer header", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({}, { status: 401 }),
  );
  await assert.rejects(client.auth.refresh("old"));
  await assert.rejects(client.auth.refresh("old"));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(
    fetch.mock.calls[0].arguments[1].headers.has("Authorization"),
    false,
  );
});
