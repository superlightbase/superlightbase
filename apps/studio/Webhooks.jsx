import React, { useState } from "react";
import {
  Webhook,
  ArrowRight,
  History,
  Pause,
  Play,
  Trash2,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { Dialog, t, english } from "./common";
import "./webhooks.css";

const labels = {
  pending: t("Menunggu", "Pending"),
  sending: t("Mengirim", "Sending"),
  retry: t("Coba lagi", "Retry"),
  failed: t("Gagal", "Failed"),
  delivered: t("Terkirim", "Delivered"),
};
const date = (value) =>
  new Date(value).toLocaleString(english ? "en-GB" : "id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

function Editor({ tables, targets, submit, busy }) {
  const [name, choose] = useState(tables[0].name);
  const table = tables.find((v) => v.name === name);
  if (!table)
    return (
      <p role="alert">{t("Tabel tidak tersedia.", "Table unavailable.")}</p>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        submit({
          source: name,
          target: data.get("target"),
          events: data.getAll("events"),
          fields: data.getAll("fields"),
        });
      }}
    >
      <label>
        {t("Tabel sumber", "Source table")}
        <select value={name} onChange={(e) => choose(e.target.value)}>
          {tables.map((row) => (
            <option key={row.name}>{row.name}</option>
          ))}
        </select>
      </label>
      <label>
        {t("Tujuan", "Destination")}
        <select name="target">
          {targets.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>{t("Peristiwa", "Events")}</legend>
        {["INSERT", "UPDATE", "DELETE"].map((v) => (
          <label key={v}>
            <input
              type="checkbox"
              name="events"
              value={v}
              defaultChecked={v === "INSERT"}
            />
            {v}
          </label>
        ))}
      </fieldset>
      <fieldset key={name}>
        <legend>{t("Kolom yang dikirim", "Fields to send")}</legend>
        {table.columns.map((c) => (
          <label key={c.name}>
            <input
              type="checkbox"
              name="fields"
              value={c.name}
              defaultChecked={c.primary}
            />
            {c.name}
          </label>
        ))}
      </fieldset>
      <p>
        {t(
          "Semua baris yang berubah dapat dikirim, termasuk baris privat yang dibatasi RLS. DELETE mengirim nilai sebelum penghapusan.",
          "All changed rows may be sent, including private rows protected by RLS. DELETE sends the previous values.",
        )}
      </p>
      <label className="hookAgree">
        <input type="checkbox" required />
        {t(
          "Saya menyetujui pengiriman kolom ini ke tujuan tersebut.",
          "I approve sending these fields to this destination.",
        )}
      </label>
      <button disabled={busy} className="primary">
        {t("Buat webhook", "Create webhook")}
      </button>
    </form>
  );
}
export default function Webhooks({
  tables,
  manager,
  controls,
  perform,
  api,
  reload,
  busy,
  error,
  report,
}) {
  const [modal, show] = useState(null);
  const [filter, select] = useState("");
  const { targets, hooks, history } = manager;
  const rows = history.filter((v) => !filter || v.status === filter);
  function close() {
    if (!busy) {
      show(null);
      report("");
    }
  }
  function change(path, method = "POST", body) {
    perform(async (valid) => {
      await api("webhooks" + path, method, body);
      if (!valid()) return;
      show(null);
      await reload(valid);
    });
  }
  return (
    <div className="hookPage">
      {!modal && error && <p role="alert">{error}</p>}
      <section className="card">
        <header>
          <h2>
            <Webhook />
            {t("Webhook database", "Database webhooks")}
          </h2>
          {controls}
          <button
            className="primary"
            disabled={busy || !targets.length || !tables.length}
            onClick={() => {
              report("");
              show({ create: true });
            }}
          >
            <Plus />
            {t("Buat webhook", "Create webhook")}
          </button>
        </header>
        {!targets.length ? (
          <div className="hookEmpty">
            <ShieldCheck />
            <div>
              <h3>{t("Siapkan tujuan pertama", "Configure a destination")}</h3>
              <p>
                {t(
                  "Atur SLB_WEBHOOK_TARGETS di lingkungan server lalu mulai ulang Core. Hanya nama tujuan yang ditampilkan di Studio.",
                  "Set SLB_WEBHOOK_TARGETS on the server and restart Core. Studio only displays destination names.",
                )}
              </p>
              <pre>
                {JSON.stringify(
                  {
                    inventory: {
                      url: "https://example.com/events",
                      secret:
                        "<32+ " + t("karakter acak", "random characters") + ">",
                    },
                  },
                  null,
                  2,
                )}
              </pre>
            </div>
          </div>
        ) : !hooks.length ? (
          <p>
            {tables.length
              ? t(
                  "Pilih tabel dan kolom untuk mengirim perubahan setelah transaksi selesai.",
                  "Choose a table and fields to send changes after commit.",
                )
              : t(
                  "Buat tabel API terlebih dahulu.",
                  "Create an API table first.",
                )}
          </p>
        ) : null}
        {hooks.map((h) => (
          <div className="hookRow" key={h.id}>
            <div>
              <strong>
                {h.source}
                <ArrowRight />
                {h.target}
              </strong>
              <p>{h.events.join(" · ")}</p>
              <p>
                {t("Kolom", "Fields")} · {h.fields.join(", ")}
              </p>
            </div>
            <span className={h.enabled && h.available ? "good" : "neutral"}>
              {!h.available
                ? t("Tujuan berubah", "Target unavailable")
                : h.enabled
                  ? t("Aktif", "Active")
                  : t("Dijeda", "Paused")}
            </span>
            <span>
              {h.queued} {t("antrean", "queued")}
            </span>
            <button
              disabled={busy || (!h.available && !h.enabled)}
              className="outline"
              onClick={() =>
                change("/" + h.id + (h.enabled ? "/pause" : "/resume"))
              }
            >
              {h.enabled ? <Pause /> : <Play />}
              {h.enabled ? t("Jeda", "Pause") : t("Lanjutkan", "Resume")}
            </button>
            <button
              disabled={busy}
              aria-label={t("Hapus ", "Delete ") + h.source + " " + h.target}
              onClick={() => show(h)}
            >
              <Trash2 />
            </button>
          </div>
        ))}
      </section>
      <section className="card">
        <header>
          <h2>
            <History />
            {t("Riwayat pengiriman", "Delivery history")}
          </h2>
          <select
            aria-label={t("Status pengiriman", "Delivery status")}
            value={filter}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">{t("Semua status", "All statuses")}</option>
            {Object.entries(labels).map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}
          </select>
        </header>
        <p>
          {t(
            "50 pengiriman terbaru. Gunakan Segarkan untuk memuat perubahan.",
            "Last 50 deliveries. Use Refresh to see changes.",
          )}
        </p>
        {!rows.length && (
          <p>
            {t("Belum ada pengiriman yang cocok.", "No matching deliveries.")}
          </p>
        )}
        {rows.map((v) => (
          <div className="hookRow" key={v.id}>
            <div>
              <strong>
                {v.event} · {v.source}
                <ArrowRight />
                {v.target}
              </strong>
              <code>{v.id}</code>
            </div>
            <div>
              <span
                className={
                  v.status === "delivered"
                    ? "good"
                    : v.status === "failed"
                      ? "hookFailed"
                      : "neutral"
                }
              >
                {labels[v.status]} {v.result}
              </span>
              {v.status === "retry" && <p>{date(v.due)}</p>}
            </div>
            <span>{v.attempts}×</span>
            <time>{date(v.updated_at)}</time>
          </div>
        ))}
      </section>
      {modal && (
        <Dialog
          title={
            modal.create
              ? t("Buat webhook", "Create webhook")
              : t("Hapus webhook?", "Delete webhook?")
          }
          close={close}
        >
          {error && <p role="alert">{error}</p>}
          {modal.create ? (
            <Editor
              tables={tables}
              targets={targets}
              busy={busy}
              submit={(body) => {
                if (!body.events.length || !body.fields.length)
                  return report(
                    t(
                      "Pilih peristiwa dan kolom.",
                      "Choose events and fields.",
                    ),
                  );
                change("", "POST", body);
              }}
            />
          ) : (
            <>
              <p>
                {modal.source} → {modal.target}
              </p>
              <p>
                {t(
                  "Antrean dan riwayat terkait akan dihapus. Pengiriman yang sedang berlangsung bisa tetap sampai.",
                  "The queue and history will be deleted. In-flight requests may still arrive.",
                )}
              </p>
              <footer>
                <button onClick={close}>{t("Batal", "Cancel")}</button>
                <button
                  disabled={busy}
                  className="danger"
                  onClick={() => change("/" + modal.id, "DELETE")}
                >
                  {t("Hapus", "Delete")}
                </button>
              </footer>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
