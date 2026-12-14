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

function session(label, seconds = 600) {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  return {
    access_token:
      "test." +
      Buffer.from(JSON.stringify({ exp, label })).toString("base64url") +
      ".test",
    refresh_token: label,
    expires_in: seconds,
    user: { session_id: "abc", id: "user", email: "a@example.test" },
  };
}
function memory() {
  const data = new Map();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
    data,
  };
}
test("managed timer rotates once, restores and uses updated JWT", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const store = memory();
  const old = session("one", 120);
  const managed = client.auth.manageSession(old, store);
  managed.dispose();
  const restored = client.auth.restoreSession(store);
  const events = [];
  const off = restored.auth.onAuthStateChange((e) => events.push(e));
  const next = session("two");
  const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.endsWith("/refresh")) {
      assert.equal(store.data.size, 0);
      assert.equal(JSON.parse(init.body).refresh_token, "one");
      return Response.json(next);
    }
    assert.equal(
      init.headers.get("Authorization"),
      "Bearer " + next.access_token,
    );
    return Response.json({ ok: true });
  });
  t.mock.timers.tick(60000);
  await new Promise((r) => setImmediate(r));
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(events, ["INITIAL_SESSION", "TOKEN_REFRESHED"]);
  assert.equal(restored.auth.getSession().refresh_token, "two");
  off();
  await restored.auth.logout();
  t.mock.timers.tick(1000000);
  assert.equal(events.length, 2);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(client.auth.restoreSession(store), null);
});
test("ambiguous rotation fails closed without reusing a token", async (t) => {
  const store = memory();
  const managed = client.auth.manageSession(session("old"), store);
  const events = [];
  managed.auth.onAuthStateChange((e) => events.push(e));
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw Error("offline");
  });
  await assert.rejects(managed.auth.refresh(), /offline/);
  await assert.rejects(managed.auth.refresh(), /Session ended/);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(store.data.size, 0);
  assert.deepEqual(events, ["INITIAL_SESSION", "REFRESH_FAILED"]);
});
test("disposal during rotation cannot resurrect a session", async (t) => {
  const store = memory();
  const managed = client.auth.manageSession(session("old"), store);
  let complete;
  t.mock.method(globalThis, "fetch", () => new Promise((r) => (complete = r)));
  const pending = managed.auth.refresh();
  await new Promise((r) => setImmediate(r));
  managed.dispose();
  complete(Response.json(session("new")));
  await assert.rejects(pending);
  assert.equal(store.data.size, 0);
  assert.equal(managed.auth.getSession(), null);
});
function fakeSockets(t) {
  const sockets = [];
  const original = globalThis.WebSocket;
  t.after(() => {
    globalThis.WebSocket = original;
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.WebSocket = class {
    constructor() {
      sockets.push(this);
    }
    send(payload) {
      assert(JSON.parse(payload).snapshot);
    }
    ready(records) {
      this.onopen();
      this.onmessage({
        data: JSON.stringify({
          type: "READY",
          visible: records.length,
          mode: "notify",
          records,
        }),
      });
    }
    drop(code) {
      this.onclose({ code, reason: "test" });
    }
    close() {}
  };
  return sockets;
}
test("a reconnect replaces the snapshot, ignores stale events and stops on auth denial", async (t) => {
  const sockets = fakeSockets(t);
  const snapshots = [];
  const pending = client
    .realtime("products")
    .on("SNAPSHOT", (e) => snapshots.push(e.records))
    .subscribe({ snapshot: true, reconnect: true });
  sockets[0].ready([{ id: 1 }]);
  const live = await pending;
  sockets[0].drop(1006);
  t.mock.timers.tick(800);
  sockets[0].ready([{ id: 3 }]);
  sockets[1].ready([]);
  assert.deepEqual(snapshots, [[{ id: 1 }], []]);
  sockets[1].drop(4401);
  t.mock.timers.tick(20000);
  assert.equal((await live.closed).code, 4401);
  assert.equal(sockets.length, 2);
});
test("unsubscribe during backoff cancels retries", async (t) => {
  const sockets = fakeSockets(t);
  const pending = client
    .realtime("products")
    .subscribe({ snapshot: true, reconnect: true });
  sockets[0].ready([]);
  const live = await pending;
  sockets[0].drop(1011);
  live.unsubscribe();
  t.mock.timers.tick(20000);
  assert.equal(sockets.length, 1);
  assert.equal((await live.closed).code, 1000);
});
test("one storage owner per origin and no rotation of displaced tokens", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({}),
  );
  const store = memory();
  const managed = client.auth.manageSession(session("old"), store);
  assert.throws(
    () => createClient(origin).auth.restoreSession(store),
    /already in use/,
  );
  const key = [...store.data.keys()][0];
  const replacement = JSON.stringify(session("other"));
  store.setItem(key, replacement);
  await assert.rejects(managed.auth.refresh(), /Stored session changed/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(store.getItem(key), replacement);
  client.auth.restoreSession(store).dispose();
});
test("MFA challenges are not sessions and are omitted from serialization", async (t) => {
  const { MFARequiredError } = await import("@superlightbase/sdk");
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.endsWith("/login"))
      return Response.json({
        mfa_required: true,
        challenge: "private-value",
        expires_in: 300,
      });
    assert(url.endsWith("/mfa/verify"));
    assert.deepEqual(JSON.parse(init.body), {
      challenge: "private-value",
      code: "123456",
    });
    return Response.json({ access_token: "completed" });
  });
  const pending = await client.auth
    .login({ email: "test@example.test", password: "demo" })
    .catch((e) => e);
  assert(pending instanceof MFARequiredError);
  assert(!JSON.stringify(pending).includes("private-value"));
  assert.equal((await pending.verify("123456")).access_token, "completed");
});
test("keyset pages preserve composite keys and reject conflicting sort or offset", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json([]),
  );
  const q = table.select("*").limit(2);
  const page = q.after({ id: "9223372036854775807", store: 2 });
  await page;
  const params = new URL(fetch.mock.calls[0].arguments[0]).searchParams;
  assert.deepEqual(JSON.parse(params.get("page.after")), {
    id: "9223372036854775807",
    store: "2",
  });
  assert.throws(() => page.offset(0));
  assert.throws(() => q.order("id").after({ id: 1 }));
  assert.throws(() => q.after({ id: 2 ** 54 }));
  assert.throws(() => q.after({}));
});
