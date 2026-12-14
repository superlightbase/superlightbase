import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { createClient } from "@superlightbase/sdk";
const [port, replica, binary] = process.argv.slice(2);
const cwd = process.cwd(),
  dir = basename(cwd);
assert(
  dirname(cwd) === realpathSync("/tmp") &&
    dir.startsWith("slb-core.") &&
    existsSync("pg/postmaster.pid") &&
    process.env.SLB_DATABASE_URL ===
      "host=/tmp/" +
        dir +
        " port=5432 user=tester dbname=postgres sslmode=disable" &&
    [port, replica].every((p) => /^\d+$/.test(p)),
  "Run with test-core.sh",
);
const url = "http://127.0.0.1:" + port;
const app = createClient(url, JSON.parse(readFileSync("slb.json")).api_key);
const other = createClient("http://127.0.0.1:" + replica);
assert(
  Array.isArray(
    await app
      .from("products")
      .select("*")
      .gte("stock", 0)
      .order("name")
      .include("categories")
      .limit(1),
  ),
);
const a = { email: "sdk-a@example.com", password: crypto.randomUUID() };
const first = await app.auth.signUp(a);
const b = await app.auth.signUp({ ...a, email: "sdk-b@example.com" });
const login = await other.auth.login(a);
const refresh = other.auth.refresh(login.refresh_token);
assert(other.auth.refresh(login.refresh_token) === refresh);
const token = (await refresh).access_token;
const user = app.asUser(token),
  notes = user.from("notes");
assert.equal((await user.auth.me()).email, a.email);
assert((await user.auth.sessions()).some((s) => s.current));
await user.auth.revokeSession(first.user.session_id);
await assert.rejects(app.asUser(first.access_token).auth.me(), { status: 401 });
const events = [];
const sub = await other
  .asUser(token)
  .realtime("notes")
  .on("INSERT", (e) => events.push(e))
  .on("UPDATE", (e) => events.push(e))
  .on("DELETE", (e) => events.push(e))
  .subscribe();
async function next(type, id) {
  for (let i = 0; i < 100 && !events.length; i++)
    await new Promise((r) => setTimeout(r, 50));
  const e = events.shift();
  assert.equal(e?.type, type);
  assert.equal(e.key.id, id);
  return e;
}
try {
  assert.equal(sub.visible, 0);
  const row = await notes.insert({ body: "Kopi + teh & es" });
  assert.equal((await next("INSERT", row.id)).record.body, row.body);
  assert.deepEqual(await app.asUser(b.access_token).from("notes").select(), []);
  assert.deepEqual(await notes.select().after({ id: row.id }), []);
  const firstKey = { id: "00000000-0000-0000-0000-000000000000" };
  assert.deepEqual(await notes.select().after(firstKey).limit(1), [row]);
  assert.deepEqual(
    await app.asUser(b.access_token).from("notes").select().after(firstKey),
    [],
  );
  assert.deepEqual(await user.rpc("note_count"), { count: 1 });
  await notes.update({ body: "baru" }).eq("id", row.id);
  assert.equal((await next("UPDATE", row.id)).record.body, "baru");
  await notes.delete().eq("id", row.id);
  assert(!("record" in (await next("DELETE", row.id))));
} finally {
  sub.unsubscribe();
  await sub.closed;
}
const managed = other.auth.manageSession(b);
const states = [];
managed.auth.onAuthStateChange((event) => states.push(event));
const own = await managed.from("notes").insert({ body: "private" });
const foreign = await notes.insert({ body: "other user" });
const snapshots = [];
const live = await managed
  .realtime("notes")
  .on("SNAPSHOT", (e) => snapshots.push(e.records))
  .subscribe({ snapshot: true, reconnect: true });
assert.deepEqual(snapshots, [[own]]);
const rotation = managed.auth.refresh();
assert(rotation === managed.auth.refresh());
await rotation;
for (let i = 0; i < 100 && snapshots.length < 2; i++)
  await new Promise((r) => setTimeout(r, 50));
assert.deepEqual(snapshots, [[own], [own]]);
assert.equal((await managed.auth.me()).id, b.user.id);
await managed.auth.logout();
assert.equal((await live.closed).code, 4401);
assert.deepEqual(states, ["INITIAL_SESSION", "TOKEN_REFRESHED", "SIGNED_OUT"]);
await assert.rejects(managed.auth.me(), /Session ended/);
await notes.delete().eq("id", foreign.id);
await user.auth.logout();
await assert.rejects(user.auth.me(), { status: 401 });
const admin = execFileSync(binary, ["admin-token"], {
  encoding: "utf8",
}).trim();
async function manage(path, method, data) {
  const response = await fetch(url + "/studio/admin/" + path, {
    method,
    headers: {
      Authorization: "Bearer " + admin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
    redirect: "error",
  });
  assert(response.ok, path + " " + response.status);
}
const path = "storage/sdk-test";
try {
  await manage("storage", "POST", { name: "sdk-test" });
  try {
    await manage(path, "PATCH", { access: "upload" });
    const files = app.storage.from("sdk-test");
    const bytes = new Uint8Array([0, 255, 19]);
    const file = await files.upload("kopi + 100%.bin", bytes);
    try {
      const result = await files.list({ q: "kopi" });
      assert.equal(result.files[0].name, "kopi + 100%.bin");
      assert.deepEqual(new Uint8Array(await files.download(file.id)), bytes);
    } finally {
      await manage(path + "/files/" + file.id, "DELETE");
    }
  } finally {
    await manage(path, "DELETE");
  }
} finally {
  await manage("token", "DELETE");
}
console.log("SDK integration passed");
