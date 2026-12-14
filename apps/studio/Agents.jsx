import React, { useState } from "react";
import {
  Bot,
  Plug,
  History,
  Plus,
  Copy,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import { Dialog, t, english } from "./common";
import "./webhooks.css";
import "./agents.css";

function Editor({ tables, busy, save }) {
  const [source, choose] = useState(tables[0].name);
  const [fields, set] = useState([]);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        save({
          name: data.get("name").trim(),
          source,
          fields,
          rpm: Number(data.get("rpm")),
        });
      }}
    >
      <label>
        {t("Nama agen", "Agent name")}
        <input
          required
          maxLength={64}
          pattern=".*\S.*"
          name="name"
          placeholder="Codex · Inventory"
        />
      </label>
      <label>
        {t("Tabel aplikasi", "App table")}
        <select
          value={source}
          onChange={(e) => {
            choose(e.target.value);
            set([]);
          }}
        >
          {tables.map((x) => (
            <option key={x.name}>{x.name}</option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>
          {t("Kolom baca dan filter", "Readable and filterable columns")} (
          {fields.length}/40)
        </legend>
        {tables
          .find((x) => x.name === source)
          ?.columns.filter((c) => /^[a-z_][a-z0-9_]{0,62}$/.test(c.name))
          .map(({ name }) => (
            <label key={name}>
              <input
                type="checkbox"
                value={name}
                checked={fields.includes(name)}
                disabled={fields.length >= 40 && !fields.includes(name)}
                onChange={(e) =>
                  set(
                    e.target.checked
                      ? [...fields, name]
                      : fields.filter((f) => f !== name),
                  )
                }
              />
              {name}
            </label>
          ))}
      </fieldset>
      <label>
        {t("Permintaan per menit", "Requests per minute")}
        <input
          name="rpm"
          type="number"
          min="1"
          max="600"
          required
          defaultValue={30}
        />
      </label>
      <p>
        {t(
          "Agen memakai peran aplikasi dan dapat membaca semua baris yang diizinkan untuk peran tersebut. Pilih hanya kolom yang diperlukan.",
          "Agents can read all rows visible to the app role. Select only required columns.",
        )}
      </p>
      <button className="primary" disabled={busy || !fields.length}>
        {t("Terbitkan token", "Issue token")}
      </button>
    </form>
  );
}

function CopyButton({ value }) {
  const [msg, set] = useState("");
  return (
    <button
      className="outline"
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set(t("Disalin", "Copied"));
        } catch {
          set(t("Salin manual", "Copy manually"));
        }
      }}
    >
      <Copy />
      {msg || t("Salin", "Copy")}
    </button>
  );
}
function Connect() {
  const [client, set] = useState("Codex");
  const args = [
    "mcp",
    "--port",
    location.port || "8090",
    "--agent-token-file",
    "/absolute/path/agent.token",
  ];
  const command = "/absolute/path/bin/slb";
  const config =
    client === "Codex"
      ? '[mcp_servers.superlightbase]\ncommand = "' +
        command +
        '"\nargs = ' +
        JSON.stringify(args)
      : JSON.stringify(
          { mcpServers: { superlightbase: { command, args } } },
          null,
          2,
        );
  return (
    <section className="card">
      <header>
        <h2>
          <Plug />
          {t("Koneksi MCP", "MCP connection")}
        </h2>
        <select
          aria-label={t("Klien MCP", "MCP client")}
          value={client}
          onChange={(e) => set(e.target.value)}
        >
          {["Codex", "Claude Code", "Cursor"].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <CopyButton key={client} value={config} />
      </header>
      <p>
        {client === "Codex"
          ? "~/.codex/config.toml"
          : client === "Cursor"
            ? ".cursor/mcp.json"
            : ".mcp.json"}{" "}
        ·{" "}
        {t(
          "Sesuaikan kedua jalur absolut. Simpan token di luar proyek dengan izin 0600. Gabungkan dengan konfigurasi yang ada.",
          "Replace both absolute paths. Keep the token outside the project with mode 0600. Merge with existing configuration.",
        )}
      </p>
      <pre>{config}</pre>
    </section>
  );
}

export default function Agents({
  manager,
  controls,
  tables,
  perform,
  api,
  reload,
  busy,
  error,
  report,
}) {
  const [modal, show] = useState(null);
  const [filter, select] = useState("");
  const available = tables.filter((x) => x.app);
  const { agents, history } = manager;
  const rows = history.filter((e) => !filter || e.agent === filter);
  function close() {
    if (!busy) {
      show(null);
      report("");
    }
  }
  function change(body) {
    perform(async (valid) => {
      const { data } = body
        ? await api("agents", "POST", body)
        : await api("agents/" + modal.id, "DELETE");
      if (!valid()) return;
      show(body ? { token: data.token } : null);
      await reload(valid);
    });
  }
  return (
    <div className="hookPage agentPage">
      {!modal && error && <p role="alert">{error}</p>}
      <section className="card">
        <header>
          <h2>
            <Bot />
            {t("Agen AI", "AI Agents")}
          </h2>
          {controls}
          <button
            className="primary"
            disabled={busy || !available.length}
            onClick={() => {
              report("");
              show({ create: true });
            }}
          >
            <Plus />
            {t("Buat agen", "Create agent")}
          </button>
        </header>
        <p>
          {t(
            "Satu token memberi akses baca ke satu tabel. Untuk mengganti izin atau kuota, buat token baru lalu cabut token lama.",
            "One token grants read access to one table. To change scope or quota, issue a new token and revoke the old one.",
          )}
        </p>
        {!agents.length && (
          <div className="hookEmpty">
            <ShieldCheck />
            <div>
              <h3>{t("Belum ada token agen", "No agent tokens yet")}</h3>
              <p>
                {available.length
                  ? t(
                      "Pilih tabel dan kolom untuk memberi agen akses terbatas.",
                      "Choose a table and columns to grant limited access.",
                    )
                  : t(
                      "Siapkan tabel yang dapat dibaca peran aplikasi terlebih dahulu.",
                      "First configure a table readable by the application role.",
                    )}
              </p>
            </div>
          </div>
        )}
        {agents.map((a) => (
          <div key={a.id} className="hookRow">
            <div>
              <strong>
                {a.name}
                <span className={a.revoked_at ? "inactive" : "active"}>
                  {a.revoked_at
                    ? t("Dicabut", "Revoked")
                    : t("Aktif", "Active")}
                </span>
              </strong>
              <code>
                {a.source} · {a.fields.join(", ")}
              </code>
              <p>
                {a.id.slice(0, 8)} · {a.rpm}{" "}
                {t("permintaan/menit", "requests/min")}
              </p>
            </div>
            {!a.revoked_at && (
              <button
                className="danger"
                disabled={busy}
                onClick={() => {
                  report("");
                  show(a);
                }}
              >
                {t("Cabut token", "Revoke token")}
              </button>
            )}
          </div>
        ))}
      </section>
      <section className="card">
        <header>
          <h2>
            <History />
            {t("Aktivitas baca", "Read activity")}
          </h2>
          <select
            aria-label={t("Filter agen", "Filter agent")}
            value={filter}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">{t("Semua agen", "All agents")}</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.id.slice(0, 8)}
              </option>
            ))}
          </select>
          <button
            className="outline"
            disabled={busy}
            onClick={() => perform(reload)}
          >
            <RefreshCw />
            {t("Muat ulang", "Refresh")}
          </button>
        </header>
        <p>
          {t(
            "100 permintaan data terakhir dengan token agen. Nilai filter dan isi baris tidak dicatat.",
            "Last 100 managed record requests. Filter values and row contents are excluded.",
          )}
        </p>
        {!rows.length && (
          <p>{t("Belum ada permintaan.", "No requests yet.")}</p>
        )}
        {rows.map((e, i) => {
          const a = agents.find((a) => a.id === e.agent);
          return (
            <div key={i} className="hookRow">
              <div>
                {a?.name} · {e.agent.slice(0, 8)}
              </div>
              <time>
                {new Date(e.at).toLocaleString(english ? "en-GB" : "id-ID")}
              </time>
              <span className={e.status === 200 ? "active" : "inactive"}>
                {e.status} ·{" "}
                {e.status === 200
                  ? t("Berhasil", "OK")
                  : e.status === 429
                    ? t("Kuota habis", "Rate limited")
                    : t("Ditolak", "Rejected")}
              </span>
            </div>
          );
        })}
      </section>
      <Connect />
      {modal && (
        <Dialog
          close={close}
          title={
            modal.create
              ? t("Buat agen", "Create agent")
              : modal.token
                ? t("Simpan token", "Save token")
                : t("Cabut token?", "Revoke token?")
          }
        >
          {error && <p role="alert">{error}</p>}
          {modal.create ? (
            <Editor tables={available} busy={busy} save={change} />
          ) : modal.token ? (
            <>
              <p>
                {t(
                  "Token hanya ditampilkan sekali. Simpan dalam berkas privat atau pengelola rahasia.",
                  "This token appears once. Save it in a private file or secret manager.",
                )}
              </p>
              <pre>{modal.token}</pre>
              <footer>
                <CopyButton value={modal.token} />
                <button className="primary" disabled={busy} onClick={close}>
                  {t("Selesai", "Done")}
                </button>
              </footer>
            </>
          ) : (
            <>
              <p>
                {modal.name} · {modal.source} · {modal.id.slice(0, 8)}
              </p>
              <p>
                {t(
                  "Permintaan berikutnya akan ditolak. Tindakan ini permanen.",
                  "Future requests will be rejected. This action is permanent.",
                )}
              </p>
              <footer>
                <button onClick={close}>{t("Batal", "Cancel")}</button>
                <button
                  className="danger"
                  disabled={busy}
                  onClick={() => change()}
                >
                  {t("Cabut token", "Revoke token")}
                </button>
              </footer>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
