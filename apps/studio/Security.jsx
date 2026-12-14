import React, { useState } from "react";
import {
  KeyRound,
  ShieldCheck,
  History,
  Plus,
  RotateCw,
  Copy,
  Check,
  SlidersHorizontal,
  Ban,
  ChevronRight,
} from "lucide-react";
import { t, Dialog, english } from "./common";
import "./security.css";

const labels = {
  create: t("Buat kunci", "Create key"),
  rotate: t("Rotasi", "Rotate"),
  revoke: t("Cabut", "Revoke"),
  limit: t("Atur batas", "Edit limit"),
  secret: t("Simpan kunci baru", "Save your new key"),
};
const date = (v) =>
  new Date(v).toLocaleString(english ? "en-GB" : "id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  });
const names = {
  "/studio/admin/security/keys/create": t("Buat kunci", "Create key"),
  "/studio/admin/security/keys/rotate": t("Rotasi kunci", "Rotate key"),
  "/studio/admin/security/keys/revoke": t("Cabut kunci", "Revoke key"),
  "/studio/admin/security/keys/limit": t("Ubah batas", "Set limit"),
  "/studio/admin/token": t("Kunci Studio", "Lock Studio"),
};
export default function Security({
  manager,
  controls,
  perform,
  api,
  reload,
  busy,
  error,
  report,
}) {
  const { keys, tables, events } = manager;
  const [tab, switchTab] = useState("keys");
  const [mode, dialog] = useState("");
  const [item, pick] = useState(null);
  const [secret, reveal] = useState("");
  const [copied, mark] = useState(false);
  const [confirm, type] = useState("");
  const [showAll, show] = useState(false);
  const active = keys.filter((k) => !k.revoked_at);
  const enabled = tables.filter((table) => table.enabled).length;
  const destructive = mode === "rotate" || mode === "revoke";
  const tabs = [
    ["keys", KeyRound, t("Kunci API", "API keys"), active.length],
    [
      "rls",
      ShieldCheck,
      t("Kebijakan RLS", "RLS policies"),
      enabled + "/" + tables.length,
    ],
    ["audit", History, t("Aktivitas admin", "Admin activity"), events.length],
  ];
  function open(action, key = null) {
    report("");
    pick(key);
    dialog(action);
    reveal("");
    mark(false);
    type("");
  }
  function submit(e) {
    e.preventDefault();
    if (busy || (destructive && confirm !== item.id.slice(0, 8))) return;
    const form = new FormData(e.currentTarget);
    const body = { id: item?.id };
    if (mode === "create") body.name = form.get("name").trim();
    if (!destructive) body.rpm = Number(form.get("rpm"));
    perform(async (valid) => {
      const { data } = await api("security/keys/" + mode, "POST", body);
      if (!valid()) return;
      open(data.key ? "secret" : "");
      reveal(data.key || "");
      await reload(valid);
    });
  }
  return (
    <section className="security card">
      <header>
        <h2>{t("Kontrol akses", "Access control")}</h2>
        {controls}
      </header>
      <div className="security-tabs">
        {tabs.map(([id, Icon, title, count]) => (
          <button
            key={id}
            disabled={busy}
            aria-pressed={tab === id}
            onClick={() => switchTab(id)}
          >
            <Icon />
            {title}
            <span>{count}</span>
          </button>
        ))}
      </div>
      {!mode && error && <p role="alert">{error}</p>}
      {tab === "keys" && (
        <>
          <div className="key-tools">
            <div>
              <h3>{t("Kunci aplikasi", "Application keys")}</h3>
              <p>
                {t(
                  "Semua kunci memakai izin yang sama. Atur batas permintaan per kunci.",
                  "All keys share permissions. Set a request limit for each key.",
                )}
              </p>
            </div>
            <button
              className="primary"
              disabled={busy}
              onClick={() => open("create")}
            >
              <Plus />
              {labels.create}
            </button>
          </div>
          {!active.length && (
            <p>{t("Belum ada kunci aktif.", "No active keys.")}</p>
          )}
          {(showAll ? keys : active).map((k) => (
            <div key={k.id} className="key-row">
              <div className="shield">
                <KeyRound />
              </div>
              <div className="key-info">
                <b>{k.name}</b>{" "}
                <span className={k.revoked_at ? "neutral" : "good"}>
                  {k.revoked_at
                    ? t("Dicabut", "Revoked")
                    : t("Aktif", "Active")}
                </span>
                <small>
                  ID {k.id.slice(0, 8)} · {k.configured ? "Core" : "Studio"} ·{" "}
                  {date(k.revoked_at || k.created_at)}
                </small>
              </div>
              {!k.revoked_at && (
                <div className="key-actions">
                  <button
                    className="outline"
                    disabled={busy}
                    onClick={() => open("limit", k)}
                  >
                    <SlidersHorizontal />
                    {k.rpm
                      ? k.rpm + t(" / menit", " / min")
                      : t("Tanpa batas", "Unlimited")}
                  </button>
                  <button
                    className="outline"
                    disabled={busy}
                    onClick={() => open("rotate", k)}
                  >
                    <RotateCw />
                    {labels.rotate}
                  </button>
                  <button
                    className="remove"
                    disabled={busy}
                    onClick={() => open("revoke", k)}
                  >
                    <Ban />
                    {labels.revoke}
                  </button>
                </div>
              )}
            </div>
          ))}
          {keys.length > active.length && (
            <button className="revoked-toggle" onClick={() => show(!showAll)}>
              {showAll
                ? t("Sembunyikan kunci dicabut", "Hide revoked keys")
                : t("Tampilkan kunci dicabut", "Show revoked keys") +
                  " (" +
                  (keys.length - active.length) +
                  ")"}
            </button>
          )}
        </>
      )}
      {tab === "rls" && (
        <>
          <div className="key-tools">
            <div>
              <h3>slb_api · Row Level Security</h3>
              <p>
                {t(
                  "Status kebijakan per tabel. Izin role PostgreSQL tetap berlaku.",
                  "Policy status by table. PostgreSQL role grants still apply.",
                )}
              </p>
            </div>
            {tables.length > 0 && (
              <progress aria-label="RLS" value={enabled} max={tables.length} />
            )}
          </div>
          {!tables.length && (
            <p>{t("Belum ada tabel di slb_api.", "No tables in slb_api.")}</p>
          )}
          {tables.map((table) => (
            <details key={table.name}>
              <summary>
                <ChevronRight />
                <b>{table.name}</b>
                <span className={table.enabled ? "good" : "neutral"}>
                  {table.enabled
                    ? table.forced
                      ? "FORCE RLS"
                      : t("RLS aktif", "RLS enabled")
                    : t("RLS nonaktif", "RLS disabled")}
                </span>
                <small>
                  {table.policies.length} {t("kebijakan", "policies")}
                </small>
              </summary>
              {!table.policies.length && (
                <p>
                  {table.enabled
                    ? t(
                        "Tanpa kebijakan, akses ditolak bagi role yang tunduk pada RLS.",
                        "Without policies, roles subject to RLS are denied.",
                      )
                    : t("Tidak ada kebijakan.", "No policies.")}
                </p>
              )}
              {table.policies.map((p) => (
                <article key={p.name}>
                  <b>{p.name}</b>
                  <p>
                    {p.command} · {p.mode} · {p.roles.join(", ")}
                  </p>
                  {p.using && <code>USING ({p.using})</code>}
                  {p.check && <code>WITH CHECK ({p.check})</code>}
                </article>
              ))}
            </details>
          ))}
        </>
      )}
      {tab === "audit" && (
        <>
          <div className="key-tools">
            <div>
              <h3>{t("Aktivitas terbaru", "Recent activity")}</h3>
              <p>
                {t(
                  "Maksimal 50 permintaan perubahan. ID sesi membedakan token admin.",
                  "Last 50 write requests. Session IDs distinguish admin tokens.",
                )}
              </p>
            </div>
          </div>
          {!events.length && (
            <p>{t("Belum ada aktivitas.", "No activity yet.")}</p>
          )}
          {events.map((e, i) => (
            <div className="audit-row" key={i}>
              <span className={e.status < 400 ? "good" : "neutral"}>
                {e.status}
              </span>
              <div>
                <b>{names[e.route] || e.method}</b> <code>{e.route}</code>
                <small>
                  {date(e.created_at)} · {t("Sesi", "Session")} {e.actor}
                </small>
              </div>
            </div>
          ))}
        </>
      )}
      {mode && (
        <Dialog title={labels[mode]} close={() => !busy && open("")}>
          {mode === "secret" ? (
            <div className="secret-box">
              <p>
                {t(
                  "Kunci ini hanya ditampilkan sekali. Simpan di pengelola rahasia dan perbarui aplikasi yang menggunakannya.",
                  "This key is shown only once. Store it securely and update your applications.",
                )}
              </p>
              <code>{secret}</code>
              {error && <p role="alert">{error}</p>}
              <footer className="actions">
                <button
                  className="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(secret);
                      mark(true);
                    } catch {
                      report(
                        t(
                          "Pilih dan salin kunci secara manual.",
                          "Select and copy the key manually.",
                        ),
                      );
                    }
                  }}
                >
                  {copied ? <Check /> : <Copy />}
                  {copied
                    ? t("Disalin", "Copied")
                    : t("Salin kunci", "Copy key")}
                </button>
                <button className="primary" onClick={() => open("")}>
                  {t("Selesai", "Done")}
                </button>
              </footer>
            </div>
          ) : (
            <form onSubmit={submit}>
              {item && (
                <div className="row-id">
                  <b>{item.name}</b>
                  <code>{item.id.slice(0, 8)}</code>
                </div>
              )}
              {mode === "create" && (
                <label>
                  {t("Nama kunci", "Key name")}
                  <input
                    name="name"
                    required
                    maxLength={64}
                    pattern={".*\\S.*"}
                    placeholder="POS Makassar"
                  />
                </label>
              )}
              {destructive ? (
                <>
                  <p>
                    {t(
                      "Kunci lama langsung berhenti berfungsi. Aplikasi yang masih menggunakannya akan kehilangan akses.",
                      "The current key will stop working immediately. Applications using it will lose access.",
                    )}{" "}
                    {mode === "rotate" &&
                      t(
                        "Kunci pengganti akan ditampilkan satu kali.",
                        "The replacement key will appear once.",
                      )}{" "}
                    {item.configured &&
                      t(
                        "File slb.json tidak diubah.",
                        "The slb.json file stays unchanged.",
                      )}
                  </p>
                  <label>
                    {t("Ketik ID untuk konfirmasi", "Enter ID to confirm")} ·{" "}
                    {item.id.slice(0, 8)}
                    <input
                      autoComplete="off"
                      required
                      value={confirm}
                      onChange={(e) => type(e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <>
                  <label>
                    {t("Permintaan per menit", "Requests per minute")}
                    <input
                      type="number"
                      name="rpm"
                      required
                      min={0}
                      max={100000}
                      defaultValue={item?.rpm ?? 60}
                    />
                  </label>
                  <p>
                    {t(
                      "0 berarti tanpa batas per kunci. Kuota dibagi antara REST, Editor SQL, Storage dan pendaftaran akun.",
                      "0 means no per-key limit. REST, SQL editor, Storage and signup share this quota.",
                    )}
                  </p>
                </>
              )}
              {error && <p role="alert">{error}</p>}
              <footer className="actions">
                <button type="button" disabled={busy} onClick={() => open("")}>
                  {t("Batal", "Cancel")}
                </button>
                <button
                  className={destructive ? "danger" : "primary"}
                  type="submit"
                  disabled={
                    busy || (destructive && confirm !== item.id.slice(0, 8))
                  }
                >
                  {mode === "limit" ? t("Simpan", "Save") : labels[mode]}
                </button>
              </footer>
            </form>
          )}
        </Dialog>
      )}
    </section>
  );
}
