import Agents from "./Agents";
import Webhooks from "./Webhooks";
import MFA from "./MFA";
import AuthSettings from "./AuthSettings";
import React, { useState, useRef, useEffect } from "react";
import {
  Users,
  Monitor,
  ShieldCheck,
  Copy,
  Check,
  Lock,
  UserPlus,
  Search,
  ChevronRight,
  RefreshCw,
  Clock3,
} from "lucide-react";
import { Dialog, t, english } from "./common";
import "./admin.css";

import Schema from "./Schema";
import Logs from "./Logs";
import Security from "./Security";
import Backups from "./Backups";
import Storage from "./Storage";
const command = "./bin/slb admin-token";
const date = (value) =>
  new Date(value).toLocaleString(english ? "en-GB" : "id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const expired = t(
  "Token admin tidak valid atau kedaluwarsa. Buat token baru.",
  "Invalid or expired admin token. Generate a new token.",
);

function Unlock({
  busy,
  unlock,
  schema,
  logs,
  storage,
  backups,
  security,
  agents,
  webhooks,
}) {
  const [copied, copy] = useState(false);
  return (
    <section className="card unlock">
      <div>
        <div className="shield">
          <ShieldCheck />
        </div>
        <h2>{t("Akses administrator", "Administrator access")}</h2>
        <p>
          {agents
            ? t(
                "Kelola izin baca, token dan kuota agen dengan token admin 15 menit.",
                "Manage read access, tokens and agent quotas with a 15-minute admin token.",
              )
            : webhooks
              ? t(
                  "Kelola pengiriman perubahan tabel dan tinjau riwayat dengan token admin 15 menit.",
                  "Manage database webhooks and delivery history with a 15-minute admin token.",
                )
              : security
                ? t(
                    "Kelola kunci aplikasi, tinjau RLS dan pantau aktivitas dengan token admin 15 menit. Jalankan perintah ini di folder proyek.",
                    "Manage keys, review RLS and inspect activity with a 15-minute admin token. Run this command in the project directory.",
                  )
                : backups
                  ? t(
                      "Gunakan token admin untuk membuat, memeriksa dan memulihkan backup. Jalankan perintah ini di folder proyek.",
                      "Use an admin token to create, verify and restore backups. Run this command in your project directory.",
                    )
                  : storage
                    ? t(
                        "Kelola bucket, file dan izin dengan token admin. Jalankan perintah ini di folder proyek. Token berlaku 15 menit.",
                        "Manage buckets, files and access with an admin token. Run this command in the project directory. Tokens last 15 minutes.",
                      )
                    : logs
                      ? t(
                          "Lihat riwayat permintaan API dengan token admin. Jalankan perintah ini di folder proyek. Token berlaku 15 menit.",
                          "View API request history with an admin token. Run this command in your project directory. Tokens last 15 minutes.",
                        )
                      : schema
                        ? t(
                            "Gunakan token admin untuk mengatur tabel, kolom, dan relasi di slb_api. Jalankan perintah ini di folder proyek. Token berlaku 15 menit.",
                            "Use an admin token to manage tables, columns and references in slb_api. Run this command in the project directory. Tokens last 15 minutes.",
                          )
                        : t(
                            "Kelola akun dan cabut sesi dengan token admin. Buat token di Terminal dari folder proyek. Token berlaku 15 menit.",
                            "Manage accounts and revoke sessions with an admin token. Run this command from the project directory. Tokens last 15 minutes.",
                          )}
        </p>
        <div className="command">
          <code>{command}</code>
          <button
            aria-label={t("Salin perintah", "Copy command")}
            onClick={async (e) => {
              const code = e.currentTarget.previousElementSibling;
              try {
                await navigator.clipboard.writeText(command);
                copy(true);
              } catch {
                window.getSelection().selectAllChildren(code);
              }
            }}
          >
            {copied ? <Check /> : <Copy />}
          </button>
        </div>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          unlock(e.currentTarget.elements.token.value.trim());
        }}
      >
        <label>
          {t("Token admin", "Admin token")}
          <input
            type="password"
            name="token"
            autoComplete="off"
            required
            placeholder={t("Tempel token admin", "Paste admin token")}
          />
        </label>
        <button className="primary" disabled={busy}>
          <Lock />
          {t("Buka pengelola", "Unlock manager")}
        </button>
        <p>
          {t(
            "Kunci API dan JWT pengguna tidak berlaku di sini.",
            "App keys and user JWTs are not accepted.",
          )}
        </p>
      </form>
    </section>
  );
}

export default function Admin({
  info,
  refresh,
  refreshRef,
  migrations = false,
  schema = false,
  logs = false,
  storage = false,
  backups = false,
  security = false,
  agents = false,
  webhooks = false,
}) {
  const [manager, show] = useState(null),
    [busy, wait] = useState(false),
    [error, report] = useState(""),
    [notice, notify] = useState(""),
    [modal, dialog] = useState(null),
    [search, filter] = useState("");
  const token = useRef(""),
    timer = useRef(),
    generation = useRef(0);
  const add = t("Buat akun", "Create account");
  function clear(message = "") {
    generation.current++;
    token.current = "";
    clearTimeout(timer.current);
    show(null);
    dialog(null);
    filter("");
    wait(false);
    notify("");
    report(message);
  }
  useEffect(
    () => () => {
      generation.current++;
      clearTimeout(timer.current);
      token.current = "";
    },
    [],
  );
  async function api(
    path,
    method = "GET",
    body,
    key = token.current,
    restricted = false,
    backend,
  ) {
    const upload = body instanceof File;
    const res = await fetch("/studio/admin/" + path, {
      method,
      cache: "no-store",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + key,
        ...(upload
          ? {
              "Content-Type": "application/octet-stream",
              "X-File-Name": encodeURIComponent(body.name),
              ...(backend ? { "X-Storage-Backend": backend } : {}),
              ...(restricted ? { "X-Restricted": "true" } : {}),
            }
          : body
            ? { "Content-Type": "application/json" }
            : {}),
      },
      body: upload ? body : body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
      clear(expired);
      throw Error(expired);
    }
    if (
      res.ok &&
      res.headers.get("Content-Type") === "application/octet-stream"
    )
      return { data: await res.blob() };
    const data = await res.json();
    if (!res.ok) throw Error(data.error || res.status);
    return { data, ttl: Number(res.headers.get("X-Admin-TTL")) };
  }
  async function perform(work) {
    if (busy) return;
    const id = generation.current;
    wait(true);
    report("");
    notify("");
    try {
      await work(() => generation.current === id);
    } catch (e) {
      if (generation.current === id) report(e.message);
    } finally {
      if (generation.current === id) wait(false);
    }
  }
  async function list(
    valid,
    query = "",
    offset = 0,
    key = token.current,
    bucket = manager?.bucket || "",
  ) {
    const { data, ttl } = await api(
      agents
        ? "agents"
        : webhooks
          ? "webhooks"
          : security
            ? "security"
            : backups
              ? "backups"
              : storage
                ? "storage?" + new URLSearchParams({ bucket, q: query, offset })
                : logs
                  ? "logs?after=" + (manager?.entries[0]?.id || 0)
                  : schema
                    ? "schema"
                    : "users?" + new URLSearchParams({ search: query, offset }),
      "GET",
      null,
      key,
    );
    if (!valid()) return;
    token.current = key;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => clear(expired), ttl * 1000);
    if (logs && !data.reset)
      data.entries = data.entries
        .concat(manager.entries)
        .slice(0, data.capacity);
    show({ ...data, query, offset, until: Date.now() + ttl * 1000 });
  }
  const reload = (valid) => list(valid, manager.query, manager.offset);
  React.useImperativeHandle(refreshRef, () => () => {
    if (manager && !modal) perform(reload);
  });
  const close = () => {
    if (!busy) {
      dialog(null);
      report("");
    }
  };
  function sessions(user) {
    perform(async (valid) => {
      const { data } = await api("users/" + user.id + "/sessions");
      if (valid()) dialog({ user, sessions: data });
    });
  }
  function create(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    perform(async (valid) => {
      await api("users", "POST", body);
      if (!valid()) return;
      dialog(null);
      filter("");
      refresh();
      notify(
        t(
          "Akun dibuat tanpa sesi login.",
          "Account created without a login session.",
        ),
      );
      await list(valid);
    });
  }
  function resetMFA() {
    perform(async (valid) => {
      await api("users/" + modal.user.id + "/mfa", "DELETE");
      if (!valid()) return;
      dialog(null);
      refresh();
      notify(
        t(
          "MFA direset dan seluruh sesi dicabut.",
          "MFA reset and all sessions revoked.",
        ),
      );
      await reload(valid);
    });
  }
  function revoke() {
    perform(async (valid) => {
      const { data } = await api(
        "users/" + modal.user.id + "/sessions/" + modal.target.id,
        "DELETE",
      );
      if (!valid()) return;
      dialog(null);
      refresh();
      notify(
        data.revoked
          ? t("Sesi dicabut.", "Session revoked.")
          : t("Sesi sudah tidak aktif.", "Session was already inactive."),
      );
      await reload(valid);
    });
  }
  const controls = manager && (
    <>
      <span className="live">
        <Clock3 />
        {t("Admin hingga", "Admin until")}{" "}
        {new Date(manager.until).toLocaleTimeString(
          english ? "en-GB" : "id-ID",
        )}
      </span>
      <button
        className="outline"
        disabled={busy}
        onClick={() =>
          perform(async (valid) => {
            try {
              await api("token", "DELETE");
              if (valid()) clear();
            } catch {
              if (valid())
                clear(
                  t(
                    "Tampilan terkunci. Pencabutan token belum terkonfirmasi.",
                    "View locked. Token revocation was not confirmed.",
                  ),
                );
            }
          })
        }
      >
        <Lock />
        {t("Kunci", "Lock")}
      </button>
    </>
  );
  if (schema || logs || storage || backups || security || agents || webhooks)
    return (
      <div className="admin">
        {!manager ? (
          <>
            {error && <p role="alert">{error}</p>}
            <Unlock
              schema={schema}
              logs={logs}
              storage={storage}
              backups={backups}
              agents={agents}
              webhooks={webhooks}
              security={security}
              busy={busy}
              unlock={(key) => perform((valid) => list(valid, "", 0, key))}
            />
          </>
        ) : agents ? (
          <Agents
            tables={info.tables}
            {...{
              manager,
              controls,
              perform,
              api,
              reload,
              busy,
              error,
              report,
            }}
          />
        ) : webhooks ? (
          <Webhooks
            tables={info.tables}
            {...{
              manager,
              controls,
              perform,
              api,
              reload,
              busy,
              error,
              report,
            }}
          />
        ) : security ? (
          <Security
            {...{
              manager,
              controls,
              perform,
              api,
              reload,
              busy,
              error,
              report,
            }}
          />
        ) : backups ? (
          <Backups
            {...{
              manager,
              controls,
              perform,
              api,
              reload,
              busy,
              error,
              report,
            }}
          />
        ) : storage ? (
          <Storage
            {...{
              manager,
              controls,
              perform,
              api,
              list,
              busy,
              error,
              report,
              notice,
              notify,
            }}
          />
        ) : logs ? (
          <Logs
            manager={manager}
            controls={controls}
            error={error}
            busy={busy}
            poll={() => perform(reload)}
          />
        ) : (
          <Schema
            migrations={migrations}
            {...{
              manager,
              controls,
              busy,
              api,
              perform,
              reload,
              refresh,
              notice,
              notify,
              report,
              error,
            }}
          />
        )}
      </div>
    );
  return (
    <div className="admin">
      <div className="summary">
        {[
          [Users, t("Pengguna terdaftar", "Registered users"), info.users],
          [Monitor, t("Sesi aktif", "Active sessions"), info.sessions],
        ].map(([Icon, label, n]) => (
          <div className="card" key={label}>
            <div className="shield">
              <Icon />
            </div>
            {label}
            <strong>{n}</strong>
          </div>
        ))}
      </div>
      {!modal && error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!manager && <MFA />}
      {manager && <AuthSettings {...{ api, perform, busy }} />}
      {!manager ? (
        <Unlock
          busy={busy}
          unlock={(key) => perform((valid) => list(valid, "", 0, key))}
        />
      ) : (
        <section className="card directory">
          <header>
            <h2>{t("Pengguna", "Users")}</h2>
            {controls}
            <button
              disabled={busy}
              className="primary"
              onClick={() => {
                report("");
                notify("");
                dialog({ create: true });
              }}
            >
              <UserPlus />
              {add}
            </button>
          </header>
          <form
            className="lookup"
            onSubmit={(e) => {
              e.preventDefault();
              perform((valid) => list(valid, search.trim()));
            }}
          >
            <input
              type="search"
              aria-label={t("Cari email", "Search email")}
              placeholder={t("Cari berdasarkan email", "Search by email")}
              value={search}
              maxLength={254}
              onChange={(e) => filter(e.target.value)}
            />
            <button className="outline" disabled={busy}>
              <Search />
              {t("Cari", "Search")}
            </button>
            <button
              type="button"
              disabled={busy}
              className="outline"
              aria-label={t("Muat ulang akun", "Reload accounts")}
              onClick={() => {
                filter("");
                perform((valid) => list(valid));
              }}
            >
              <RefreshCw />
            </button>
          </form>
          {!manager.users.length && (
            <p className="blank">
              {manager.query
                ? t("Tidak ada email yang cocok.", "No matching email.")
                : t(
                    "Belum ada akun. Pilih Buat akun untuk memulai.",
                    "No accounts yet. Select Create account to get started.",
                  )}
            </p>
          )}
          {manager.users.map((user) => (
            <button
              className="person"
              disabled={busy}
              key={user.id}
              onClick={() => sessions(user)}
            >
              <span className="avatar">
                {user.email.slice(0, 1).toUpperCase()}
              </span>
              <span>
                <b>{user.email}</b>
                <small>
                  {t("Terdaftar", "Created")} {date(user.created_at)} ·{" "}
                  {user.verified
                    ? t("Terverifikasi", "Verified")
                    : t("Belum diverifikasi", "Unverified")}
                </small>
              </span>
              <span className={user.active ? "good" : "neutral"}>
                {user.active} {t("sesi", "sessions")}
              </span>
              <ChevronRight />
            </button>
          ))}
          {(manager.more || manager.offset > 0) && (
            <footer>
              <button
                disabled={busy || !manager.offset}
                onClick={() =>
                  perform((valid) =>
                    list(valid, manager.query, manager.offset - 20),
                  )
                }
              >
                ← {t("Sebelumnya", "Previous")}
              </button>
              {manager.offset / 20 + 1}
              <button
                disabled={busy || !manager.more}
                onClick={() =>
                  perform((valid) =>
                    list(valid, manager.query, manager.offset + 20),
                  )
                }
              >
                {t("Berikutnya", "Next")} →
              </button>
            </footer>
          )}
        </section>
      )}
      {modal && (
        <Dialog
          close={close}
          title={
            modal.create
              ? add
              : modal.reset
                ? t("Reset MFA akun ini?", "Reset MFA for this account?")
                : modal.target
                  ? t("Cabut sesi?", "Revoke session?")
                  : t("Sesi aktif", "Active sessions")
          }
        >
          {modal.create ? (
            <form onSubmit={create}>
              <label>
                Email
                <input
                  type="email"
                  name="email"
                  required
                  autoComplete="off"
                  maxLength={254}
                />
              </label>
              <label>
                {t("Kata sandi", "Password")}
                <input
                  type="password"
                  name="password"
                  autoComplete="new-password"
                  minLength={12}
                  required
                />
              </label>
              <p>
                {t(
                  "Minimal 12 karakter. Pengguna perlu login sendiri.",
                  "At least 12 characters. The user must sign in separately.",
                )}
              </p>
              {error && <p role="alert">{error}</p>}
              <footer>
                <button type="button" disabled={busy} onClick={close}>
                  {t("Batal", "Cancel")}
                </button>
                <button className="primary" disabled={busy}>
                  {add}
                </button>
              </footer>
            </form>
          ) : (
            <>
              <div className="row-id">
                <b>{modal.user.email}</b>
                <code>{modal.user.id}</code>
              </div>
              {!modal.target && (
                <div className="mfaNote">
                  {modal.user.mfa ? (
                    <>
                      {modal.reset ? (
                        <>
                          {t(
                            "Pastikan identitas pemilik akun sudah diperiksa. Reset menghapus MFA dan kode pemulihan serta mencabut semua sesi.",
                            "Verify the account owner first. Reset removes MFA and recovery codes and revokes every session.",
                          )}
                          <footer>
                            <button
                              disabled={busy}
                              onClick={() => dialog({ ...modal, reset: false })}
                            >
                              {t("Batal", "Cancel")}
                            </button>
                            <button
                              disabled={busy}
                              className="danger"
                              onClick={resetMFA}
                            >
                              {t("Ya, reset MFA", "Confirm MFA reset")}
                            </button>
                          </footer>
                        </>
                      ) : (
                        <>
                          {t("MFA aktif", "MFA enabled")}
                          <button
                            className="outline"
                            disabled={busy}
                            onClick={() => dialog({ ...modal, reset: true })}
                          >
                            Reset MFA
                          </button>
                        </>
                      )}
                    </>
                  ) : (
                    t("MFA belum aktif", "MFA not enabled")
                  )}
                </div>
              )}
              {!modal.reset && !modal.sessions.length && (
                <p>{t("Tidak ada sesi aktif.", "No active sessions.")}</p>
              )}
              {!modal.reset &&
                (modal.target ? [modal.target] : modal.sessions).map(
                  (session) => (
                    <div className="entry" key={session.id}>
                      <code>{session.id}</code>
                      <p>
                        {t("Login", "Signed in")} · {date(session.created_at)}
                        <br />
                        {t("Berakhir", "Expires")} · {date(session.expires_at)}
                      </p>
                      {!modal.target && (
                        <button
                          className="remove"
                          onClick={() => dialog({ ...modal, target: session })}
                        >
                          {t("Cabut sesi", "Revoke session")}
                        </button>
                      )}
                    </div>
                  ),
                )}
              {modal.target && (
                <>
                  <p>
                    {t(
                      "Pengguna harus login kembali pada sesi ini. Sesi lainnya tetap aktif.",
                      "This session will require a new login. Other sessions remain active.",
                    )}
                  </p>
                  <footer className="actions">
                    <button
                      disabled={busy}
                      onClick={() => {
                        report("");
                        dialog({ ...modal, target: null });
                      }}
                    >
                      {t("Batal", "Cancel")}
                    </button>
                    <button disabled={busy} className="danger" onClick={revoke}>
                      {t("Ya, cabut sesi", "Confirm revocation")}
                    </button>
                  </footer>
                </>
              )}
              {error && <p role="alert">{error}</p>}
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
