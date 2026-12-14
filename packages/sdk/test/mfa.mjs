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
import { MFARequiredError } from "@superlightbase/sdk";
import { createHmac } from "node:crypto";
function totp(secret, step) {
  const bits = [...secret]
    .map((c) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        .indexOf(c)
        .toString(2)
        .padStart(5, "0"),
    )
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", key).update(b).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1000000).padStart(
    6,
    "0",
  );
}
const input = { email: "mfa@example.test", password: crypto.randomUUID() };
const signup = await app.auth.signUp(input);
const old = app.asUser((await other.auth.login(input)).access_token);
const owner = app.asUser(signup.access_token);
const mfa = owner.auth.mfa;
const setup = await mfa.enroll();
assert(setup.uri.startsWith("otpauth://totp/"));
assert(setup.qr.startsWith("data:image/png;base64,iVBOR"));
assert.equal((await mfa.status()).enabled, false);
await assert.rejects(old.auth.mfa.confirm("123456"), { status: 409 });
const step = Math.floor(Date.now() / 30000);
const initial = totp(setup.secret, step);
const { recovery_codes: codes } = await mfa.confirm(initial);
assert.equal(new Set(codes).size, 8);
await assert.rejects(old.auth.me(), { status: 401 });
await assert.rejects(mfa.enroll(), { status: 409 });
async function challenge(client) {
  const result = await client.auth.login(input).catch((e) => e);
  assert(result instanceof MFARequiredError);
  return result;
}
const a = await challenge(app),
  b = await challenge(other);
await assert.rejects(a.verify(initial), { status: 400 });
const results = await Promise.allSettled([
  a.verify(codes[0]),
  b.verify(codes[0]),
]);
assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
const success = results.findIndex((r) => r.status === "fulfilled");
await assert.rejects([a, b][success].verify(codes[1]), { status: 400 });
assert.equal((await mfa.status()).remaining, 7);
const next = await (
  await challenge(other)
).verify(totp(setup.secret, step + 1));
assert.equal(
  (await app.asUser(next.access_token).auth.me()).id,
  signup.user.id,
);
const replacement = await mfa.regenerate(codes[1]);
await assert.rejects(mfa.disable(codes[2]), { status: 400 });
const pending = await challenge(other);
await mfa.disable(replacement.recovery_codes[0]);
await assert.rejects(pending.verify(codes[3]), { status: 400 });
await assert.rejects(owner.auth.me(), { status: 401 });
const fresh = await app.auth.login(input);
const user = app.asUser(fresh.access_token);
const again = await user.auth.mfa.enroll();
await user.auth.mfa.confirm(totp(again.secret, Math.floor(Date.now() / 30000)));
const locked = await challenge(other);
for (let i = 0; i < 5; i++)
  await assert.rejects(locked.verify("invalid"), { status: 400 });
await assert.rejects(locked.verify("invalid"), { status: 429 });
const admin = execFileSync(binary, ["admin-token"], {
  encoding: "utf8",
}).trim();
const path = url + "/studio/admin/users/" + signup.user.id + "/mfa";
async function reset(token) {
  return fetch(path, {
    method: "DELETE",
    headers: { Authorization: "Bearer " + token },
  });
}
assert.equal((await reset(fresh.access_token)).status, 401);
assert.equal((await reset(admin)).status, 200);
await assert.rejects(user.auth.me(), { status: 401 });
await fetch(url + "/studio/admin/token", {
  method: "DELETE",
  headers: { Authorization: "Bearer " + admin },
});
console.log(
  "MFA TOTP, recovery race, challenge replay, revocation and admin reset passed",
);
