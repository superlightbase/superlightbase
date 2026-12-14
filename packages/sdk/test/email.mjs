import { createClient } from "@superlightbase/sdk";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, realpathSync } from "node:fs";
import { basename, dirname } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
const [port, replica, binary] = process.argv.slice(2);
const cwd = process.cwd();
assert(
  dirname(cwd) === realpathSync("/tmp") &&
    basename(cwd).startsWith("slb-core.") &&
    existsSync("pg/postmaster.pid") &&
    [port, replica].every((p) => /^\d+$/.test(p)),
);
const relay = "127.0.0.1:" + readFileSync("smtp.port", "utf8");
assert.equal(process.env.SLB_SMTP_RELAY, relay);
const url = "http://127.0.0.1:" + port;
const apiKey = JSON.parse(readFileSync("slb.json")).api_key;
const app = createClient(url, apiKey);
const other = createClient("http://127.0.0.1:" + replica);
const admin = execFileSync(binary, ["admin-token"], {
  encoding: "utf8",
}).trim();
async function settings(body, key = admin, status = 200) {
  const res = await fetch(url + "/studio/admin/auth-settings", {
    method: body ? "PUT" : "GET",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    redirect: "error",
  });
  assert.equal(res.status, status);
  return res.json();
}
async function code(kind) {
  for (let i = 0; i < 100 && !existsSync(kind + ".code"); i++) await delay(50);
  return readFileSync(kind + ".code", "utf8");
}
const original = (await settings()).settings;
try {
  await settings(undefined, apiKey, 401);
  const cfg = {
    ...original,
    relay,
    days: 2,
    minutes: 7,
    sender: "sender@example.test",
    verification: "verify {{code}}",
    recovery: "reset {{code}}",
  };
  await settings({ ...cfg, relay: "wrong.example.test:465" }, admin, 400);
  await settings({ ...cfg, verification: "missing" }, admin, 400);
  await settings(cfg);
  const email = "mail@example.test";
  const login = { email, password: crypto.randomUUID() };
  const session = await app.auth.signUp(login);
  assert.equal(session.expires_in, 420);
  const user = other.asUser(session.access_token);
  const sessions = await user.auth.sessions();
  assert.equal(
    Date.parse(sessions[0].expires_at) - Date.parse(sessions[0].created_at),
    172800000,
  );
  assert.equal((await user.auth.emailStatus()).verified, false);
  await user.auth.requestVerification();
  const verify = await code("verify");
  await user.auth.verifyEmail(verify);
  await assert.rejects(user.auth.verifyEmail(verify), { status: 400 });
  assert.equal((await user.auth.emailStatus()).verified, true);
  assert.deepEqual(
    await other.auth.forgotPassword("missing@example.test"),
    await app.auth.forgotPassword(email),
  );
  const password = crypto.randomUUID();
  const reset = await code("reset");
  await assert.rejects(user.auth.verifyEmail(reset), { status: 400 });
  await other.auth.resetPassword({ email, password, code: reset });
  await assert.rejects(
    app.auth.resetPassword({ email, password, code: reset }),
    { status: 400 },
  );
  await assert.rejects(user.auth.me(), { status: 401 });
  await assert.rejects(app.auth.refresh(session.refresh_token), {
    status: 401,
  });
  await assert.rejects(app.auth.login(login), { status: 401 });
  await other.auth.login({ email, password });
  assert.deepEqual(
    (await settings()).events
      .filter((e) => e.email === email)
      .map((e) => e.success),
    [true, false],
  );
  console.log(
    "SMTP STARTTLS, verification, password reset, revocation, login history and TTL passed",
  );
} finally {
  await settings(original);
  await fetch(url + "/studio/admin/token", {
    method: "DELETE",
    headers: { Authorization: "Bearer " + admin },
  });
}
