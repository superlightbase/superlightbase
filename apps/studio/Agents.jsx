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

const duration = t("Masa berlaku (hari)", "Validity (days)");
const quota = t("Permintaan per menit", "Requests per minute");
const presets = [
  ["manual", t("Pilih manual", "Manual"), 30, () => false],
  [
    "developer",
    "Developer",
    60,
    (c) => c.primary || ["name", "title"].includes(c.name),
  ],
  [
    "analyst",
    "Data analyst",
    30,
    (c) =>
      !c.primary &&
      /^(integer|smallint|bigint|numeric|real|double precision|date|timestamp)/.test(
        c.type,
      ),
  ],
  [
    "monitor",
    "Monitoring",
    12,
    (c) => ["status", "updated_at", "created_at"].includes(c.name),
  ],
];
function Editor({ tables, busy, save }) {
  const [source, choose] = useState(tables[0].name);
  const [scopes, set] = useState(new Map());
  const [rpm, limit] = useState(30);
  const table = tables.find((x) => x.name === source);
  const columns =
    table?.columns.filter((c) => /^[a-z_][a-z0-9_]{0,62}$/.test(c.name)) || [];
  const fields = scopes.get(source) || [];
  function select(list) {
    const next = new Map(scopes);
    if (list.length) next.set(source, list);
    else next.delete(source);
    set(next);
  }
  const full = scopes.size >= 8 && !fields.length;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        save({
          name: data.get("name").trim(),
          scopes: Array.from(scopes, ([source, fields]) => ({
            source,
            fields,
          })),
          rpm: Number(rpm),
          days: Number(data.get("days")),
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
        <select value={source} onChange={(e) => choose(e.target.value)}>
          {tables.map((x) => (
            <option key={x.name}>{x.name}</option>
          ))}
        </select>
      </label>
      <label>
        {t(
          "Preset untuk tabel ini dan kuota agen",
          "Preset for this table and agent quota",
        )}
        <select
          disabled={full}
          value=""
          onChange={(e) => {
            const [, , rate, test] = presets.find(
              (p) => p[0] === e.target.value,
            );
            limit(rate);
            select(
              columns
                .filter(test)
                .slice(0, 40)
                .map((c) => c.name),
            );
          }}
        >
          <option disabled value="">
            {t("Terapkan preset…", "Apply preset…")}
          </option>
          {presets.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <fieldset disabled={full}>
        <legend>
          {t("Kolom baca dan filter", "Readable and filterable columns")} (
          {fields.length}/40)
        </legend>
        {columns.map(({ name }) => (
          <label key={name}>
            <input
              type="checkbox"
              value={name}
              checked={fields.includes(name)}
              disabled={fields.length >= 40 && !fields.includes(name)}
              onChange={(e) =>
                select(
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
      <div className="scopeList">
        <b>
          {t("Izin terpilih", "Selected scopes")} · {scopes.size}/8
        </b>
        {Array.from(scopes, ([name, list]) => (
          <button type="button" key={name} onClick={() => choose(name)}>
            {name} · {list.join(", ")}
          </button>
        ))}
        <p>
          {t(
            "Ganti tabel untuk menambahkan kolom lain. Hilangkan semua centang untuk menghapus tabel. Periksa hasil preset sebelum menerbitkan token.",
            "Switch tables to add columns. Clear all checks to remove a table. Verify preset selections before issuing a token.",
          )}
        </p>
      </div>
      <label>
        {quota}
        <input
          name="rpm"
          type="number"
          min="1"
          max="600"
          required
          value={rpm}
          onChange={(e) => limit(e.target.value)}
        />
      </label>
      <label>
        {duration}
        <input
          name="days"
          type="number"
          min="1"
          max="365"
          required
          defaultValue={30}
        />
      </label>
      <p>
        {t(
          "Agen dapat membaca semua baris yang terlihat oleh peran aplikasi.",
          "Agents can read all rows visible to the application role.",
        )}
      </p>
      <button className="primary" disabled={busy || !scopes.size}>
        {t("Terbitkan token", "Issue token")}
      </button>
    </form>
  );
}

const actions = {
  quota: t("Ubah kuota", "Change quota"),
  rotate: t("Rotasi token", "Rotate token"),
  retention: t("Retensi log", "Log retention"),
};
function Settings({ modal, busy, save }) {
  const retention = modal.action === "retention";
  const rotate = modal.action === "rotate";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const value = Number(e.currentTarget.elements.valueInput.value);
        save(
          retention
            ? { days: value }
            : rotate
              ? { days: value, generation: modal.generation }
              : { rpm: value },
        );
      }}
    >
      <p>{modal.name}</p>
      <label>
        {retention
          ? t("Simpan log selama (hari)", "Keep logs for (days)")
          : rotate
            ? duration
            : quota}
        <input
          type="number"
          required
          name="valueInput"
          min={retention ? 0 : 1}
          max={retention ? 3650 : rotate ? 365 : 600}
          defaultValue={retention ? modal.days : rotate ? 30 : modal.rpm}
        />
      </label>
      <p>
        {retention
          ? t(
              "Berlaku untuk semua agen. Nilai 0 menonaktifkan pembersihan. Log PostgreSQL yang lebih lama akan dihapus permanen pada siklus berikutnya.",
              "Applies to all agents. Set 0 to disable cleanup. Older PostgreSQL events are permanently deleted on the next pass.",
            )
          : rotate
            ? t(
                "Token lama langsung berhenti berlaku. Simpan token baru dan mulai ulang klien MCP. Izin dan penggunaan kuota tetap sama.",
                "The old token stops working immediately. Save the new token and restart MCP. Permissions and quota usage carry over.",
              )
            : t(
                "Berlaku langsung untuk seluruh tabel agen. Hitungan menit berjalan tetap dipakai.",
                "Applies to all agent tables immediately. Current usage is preserved.",
              )}
      </p>
      <button className="primary" disabled={busy}>
        {rotate ? actions.rotate : t("Simpan", "Save")}
      </button>
    </form>
  );
}

function Usage({ manager, filter }) {
  const buckets = Array.from({ length: 24 }, (_, i) => ({
    total: 0,
    ok: 0,
    label: new Date(
      Date.parse(manager.hour) - (23 - i) * 3600000,
    ).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
  }));
  for (const v of manager.usage) {
    if (filter && v.agent !== filter) continue;
    const b = buckets[23 - v.age];
    if (b) {
      b.ok += v.ok;
      b.total += v.total;
    }
  }
  const max = Math.max(1, ...buckets.map((b) => b.total));
  const total = buckets.reduce((s, b) => s + b.total, 0);
  const ok = buckets.reduce((s, b) => s + b.ok, 0);
  return (
    <div className="agentUsage">
      <strong>
        {total} {t("permintaan · 24 jam", "requests · 24 hours")}
      </strong>
      <p>
        {ok} {t("berhasil", "successful")} · {total - ok}{" "}
        {t("ditolak", "rejected")}
      </p>
      <div className="agentBars" aria-hidden="true">
        {buckets.map((b, i) => (
          <div key={i} title={b.label + " · " + b.total}>
            <i style={{ height: (b.total / max) * 100 + "%" }} />
          </div>
        ))}
      </div>
      <div className="agentAxis">
        {[0, 6, 12, 18, 23].map((i) => (
          <span key={i}>{buckets[i].label}</span>
        ))}
      </div>
      <details>
        <summary>{t("Rincian per jam", "Hourly breakdown")}</summary>
        {buckets.map((b) => (
          <p key={b.label}>
            {b.label} · {b.ok} {t("berhasil", "successful")} · {b.total - b.ok}{" "}
            {t("ditolak", "rejected")}
          </p>
        ))}
      </details>
    </div>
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
      const { data } = modal.action
        ? await api(
            modal.action === "retention"
              ? "agents/retention"
              : "agents/" + modal.id + "/" + modal.action,
            "POST",
            body,
          )
        : body
          ? await api("agents", "POST", body)
          : await api("agents/" + modal.id, "DELETE");
      if (!valid()) return;
      show(data.token ? { token: data.token } : null);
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
            "Pilih hingga delapan tabel per agen. Semua tabel memakai kuota yang sama.",
            "Select up to eight tables per agent. All tables share one quota.",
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
                <span
                  className={a.revoked_at || a.expired ? "inactive" : "active"}
                >
                  {a.revoked_at
                    ? t("Dicabut", "Revoked")
                    : a.expired
                      ? t("Kedaluwarsa", "Expired")
                      : t("Aktif", "Active")}
                </span>
              </strong>
              {a.scopes.map((scope) => (
                <code key={scope.source}>
                  {scope.source} · {scope.fields.join(", ")}
                </code>
              ))}
              <p>
                {a.expires_at
                  ? t("Berlaku hingga ", "Expires ") +
                    new Date(a.expires_at).toLocaleString(
                      english ? "en-GB" : "id-ID",
                    )
                  : t("Tanpa kedaluwarsa", "No expiry")}
              </p>
              <p>
                {a.id.slice(0, 8)} · {a.rpm}{" "}
                {t("permintaan/menit", "requests/min")}
              </p>
            </div>
            {!a.revoked_at &&
              ["quota", "rotate"].map((action) => (
                <button
                  className="outline"
                  key={action}
                  disabled={busy}
                  onClick={() => {
                    report("");
                    show({ ...a, action });
                  }}
                >
                  {actions[action]}
                </button>
              ))}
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
        <Usage manager={manager} filter={filter} />
        <button
          className="outline"
          disabled={busy}
          onClick={() => {
            report("");
            show({ action: "retention", days: manager.retention });
          }}
        >
          {actions.retention} ·{" "}
          {manager.retention
            ? manager.retention + t(" hari", " days")
            : t("Nonaktif", "Off")}
        </button>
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
            modal.action
              ? actions[modal.action]
              : modal.create
                ? t("Buat agen", "Create agent")
                : modal.token
                  ? t("Simpan token", "Save token")
                  : t("Cabut token?", "Revoke token?")
          }
        >
          {error && <p role="alert">{error}</p>}
          {modal.action ? (
            <Settings modal={modal} busy={busy} save={change} />
          ) : modal.create ? (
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
                {modal.name} · {modal.scopes.map((s) => s.source).join(", ")} ·{" "}
                {modal.id.slice(0, 8)}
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
