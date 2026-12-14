import React, { useState } from "react";
import {
  History,
  Download,
  Plus,
  Undo2,
  ShieldCheck,
  Database,
  Columns3,
} from "lucide-react";
import { Dialog, t, english } from "./common";
import "./migrations.css";

function download(name, sql) {
  const url = URL.createObjectURL(
    new Blob(
      [
        "BEGIN;\nSET LOCAL search_path = pg_catalog;\nSET LOCAL lock_timeout = '1500ms';\n" +
          sql +
          "\nCOMMIT;\n",
      ],
      { type: "application/sql" },
    ),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".sql";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SQL({ name, sql, allow }) {
  return (
    <div className="migrationSQL">
      <div>
        <b>SQL</b>
        {allow && (
          <button
            type="button"
            className="outline"
            onClick={() => download(name, sql)}
          >
            <Download />
            {t("Ekspor SQL", "Export SQL")}
          </button>
        )}
      </div>
      <pre tabIndex={0}>{sql}</pre>
      {allow && (
        <p>
          {t(
            "Ekspor hanya berisi perubahan skema. Buat backup di database tujuan sebelum menjalankannya.",
            "Exports contain schema changes only. Back up the destination database before running them.",
          )}
        </p>
      )}
    </div>
  );
}

export function Preview({ plan, busy }) {
  const dropping = plan.operation === "rollback";
  return (
    <div className="migrationPreview">
      <div className="migrationValid">
        <ShieldCheck />
        {t("Validasi PostgreSQL berhasil", "PostgreSQL validation passed")}
      </div>
      <div className="migrationDiff">
        {[plan.before, plan.after].map((columns, i) => (
          <div key={i}>
            <b>
              {i ? t("Sesudah", "After") : t("Sebelum", "Before")} ·{" "}
              {columns.length}
            </b>
            {!columns.length && (
              <p>{t("Tabel belum ada", "Table does not exist")}</p>
            )}
            {columns.map((c) => {
              const changed = !(i ? plan.before : plan.after).some(
                (v) => v.name === c.name,
              );
              return (
                <code key={c.name} className={changed ? "delta" : ""}>
                  {changed ? (i ? "+ " : "− ") : ""}
                  {c.name} · {c.type}
                  {c.primary ? " PK" : ""}
                  {c.nullable ? "" : " NOT NULL"}
                  {c.reference ? " → " + c.reference : ""}
                </code>
              );
            })}
          </div>
        ))}
      </div>
      <SQL
        name={plan.operation + "_" + plan.table}
        sql={plan.sql}
        allow={!dropping}
      />
      <p role="status">
        {busy
          ? t(
              "Menyiapkan backup dan memeriksa perubahan…",
              "Preparing backup and checking changes…",
            )
          : t(
              "Core membuat dan memverifikasi backup lokal terenkripsi sebelum mengubah skema. Proses berhenti jika backup gagal.",
              "Core creates and verifies an encrypted local backup before changing the schema. A failed backup stops the operation.",
            )}
      </p>
    </div>
  );
}

const labels = {
  create: t("Buat tabel", "Create table"),
  add: t("Tambah kolom", "Add column"),
  rollback: "Rollback",
};
const stamp = (at) => new Date(at).toLocaleString(english ? "en-GB" : "id-ID");
export default function Migrations({
  manager,
  controls,
  open,
  api,
  perform,
  busy,
  error,
  notice,
  report,
  notify,
  reload,
  refresh,
  editing,
}) {
  const [selected, select] = useState("");
  const [undo, setUndo] = useState(null);
  const table =
    manager.tables.find((x) => x.name === selected) || manager.tables[0];
  function close() {
    if (!busy) {
      setUndo(null);
      report("");
    }
  }
  function preview(event) {
    perform(async (valid) => {
      const { data } = await api("schema/rollback/preview", "POST", {
        id: event.id,
      });
      if (valid()) setUndo({ event, data });
    });
  }
  function rollback(e) {
    e.preventDefault();
    const confirm = e.currentTarget.elements.confirmation.value;
    perform(async (valid) => {
      const { data } = await api("schema/rollback", "POST", {
        id: undo.event.id,
        plan: undo.data.plan,
        confirm,
      });
      if (!valid()) return;
      setUndo(null);
      refresh();
      notify(
        t("Rollback selesai. Backup ", "Rollback complete. Backup ") +
          data.backup,
      );
      await reload(valid);
    });
  }
  return (
    <div className="migrationPage">
      <section className="card">
        <header>
          <h2>
            <Database /> slb_api
          </h2>
          {controls}
        </header>
        <p>
          {t(
            "Bandingkan skema, tinjau SQL, lalu terapkan perubahan ke database lokal.",
            "Compare the schema, review SQL and apply changes to the local database.",
          )}
        </p>
        <div className="migrationTools">
          <button
            className="primary"
            disabled={busy}
            onClick={() => open("new")}
          >
            <Plus />
            {labels.create}
          </button>
          {table && (
            <>
              <select
                aria-label={t("Tabel tujuan", "Target table")}
                value={table.name}
                onChange={(e) => select(e.target.value)}
              >
                {manager.tables.map((x) => (
                  <option key={x.name}>{x.name}</option>
                ))}
              </select>
              <button
                className="outline"
                disabled={busy}
                onClick={() => open(table)}
              >
                <Columns3 />
                {labels.add}
              </button>
            </>
          )}
        </div>
        {notice && <p role="status">{notice}</p>}
        {!editing && !undo && error && <p role="alert">{error}</p>}
      </section>
      <section className="card">
        <header>
          <h2>
            <History />
            {t("Riwayat Studio", "Studio history")}
          </h2>
        </header>
        <p>
          {t(
            "100 perubahan terbaru sejak v0.9.4. Hanya kolom terakhir yang kosong, tanpa relasi, dependensi atau RLS yang dapat dibatalkan.",
            "Last 100 changes since v0.9.4. Only the latest empty column without references, dependencies or RLS can be rolled back.",
          )}
        </p>
        {!manager.history.length && (
          <p>
            {t("Belum ada perubahan melalui Studio.", "No Studio changes yet.")}
          </p>
        )}
        {manager.history.map((e) => (
          <div className="migrationRow" key={e.id}>
            <div>
              <strong>
                #{e.id} · {labels[e.operation]} · {e.target}
                {e.column_name ? "." + e.column_name : ""}
                {e.reverts ? " (#" + e.reverts + ")" : ""}
              </strong>
              <p>
                {stamp(e.at)} · Admin {e.actor}
              </p>
              <p>Backup · {e.backup}</p>
            </div>
            {e.can_rollback && (
              <button
                disabled={busy}
                className="outline"
                onClick={() => preview(e)}
              >
                <Undo2 />
                {t("Tinjau rollback", "Review rollback")}
              </button>
            )}
            <details>
              <summary>{t("Lihat SQL", "View SQL")}</summary>
              <SQL
                name={"studio_" + e.id + "_" + e.target}
                sql={e.sql_text}
                allow={e.operation !== "rollback"}
              />
            </details>
          </div>
        ))}
      </section>
      <section className="card">
        <header>
          <h2>
            <ShieldCheck />
            {t("Migrasi Core", "Core migrations")} · {manager.core.length}
          </h2>
        </header>
        <p>
          {t(
            "Diterapkan otomatis saat Core dimulai. Riwayat ini hanya dapat dibaca.",
            "Applied automatically when Core starts. This history is read-only.",
          )}
        </p>
        {manager.core.map((e) => (
          <div className="migrationRow" key={e.version}>
            <code>
              {String(e.version).padStart(5, "0")} · {e.name}
            </code>
            <time>{stamp(e.at)}</time>
          </div>
        ))}
      </section>
      {undo && (
        <Dialog title={t("Tinjau rollback", "Review rollback")} close={close}>
          <form onSubmit={rollback}>
            <strong>
              {undo.event.target}.{undo.event.column_name}
            </strong>
            <Preview plan={undo.data} busy={busy} />
            <label>
              {t(
                "Ketik ROLLBACK untuk menghapus kolom ini secara permanen.",
                "Type ROLLBACK to permanently remove this column.",
              )}
              <input
                required
                autoComplete="off"
                name="confirmation"
                pattern="ROLLBACK"
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <footer>
              <button disabled={busy} type="button" onClick={close}>
                {t("Batal", "Cancel")}
              </button>
              <button disabled={busy} className="danger">
                Rollback
              </button>
            </footer>
          </form>
        </Dialog>
      )}
    </div>
  );
}
