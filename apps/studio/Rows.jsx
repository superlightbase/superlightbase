import React, { useState, useMemo } from "react";
import { useReactTable, getCoreRowModel } from "@tanstack/react-table";
import { Lock, Plus, RefreshCw } from "lucide-react";
import { request, Dialog, t } from "./common";

export default function Rows({ table }) {
  const [key, unlock] = useState(""),
    [rows, set] = useState([]),
    [offset, page] = useState(0),
    [error, report] = useState(""),
    [busy, wait] = useState(false),
    [adding, add] = useState(false);
  const url = "/rest/v1/" + table.name;
  const columns = useMemo(
    () =>
      table.columns.map((c, i) => ({
        id: String(i),
        accessorFn: (row) => row[c.name],
      })),
    [table.columns],
  );
  const grid = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });
  async function load(token, start) {
    wait(true);
    report("");
    try {
      const result = await request(url + "?limit=21&offset=" + start, token);
      unlock(token);
      set(result);
      page(start);
    } catch (e) {
      report(e.message);
    } finally {
      wait(false);
    }
  }
  async function insert(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const payload = Object.fromEntries(
      [...form].filter(([, value]) => value !== ""),
    );
    wait(true);
    report("");
    try {
      await request(url, key, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      add(false);
      await load(key, 0);
    } catch (e) {
      report(e.message);
    } finally {
      wait(false);
    }
  }
  const label = table.app
    ? t("Kunci API aplikasi", "App API key")
    : t("Token akses pengguna (JWT)", "User access token (JWT)");
  const title = t("Tambah baris", "Add row");
  return (
    <section className="card details">
      {!key ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            load(e.currentTarget.token.value.trim(), 0);
          }}
        >
          <label>
            {label}
            <input type="password" required name="token" autoComplete="off" />
          </label>
          <p>
            {t(
              "Kredensial hanya digunakan selama tabel ini terbuka.",
              "Credentials are used only while this table is open.",
            )}
          </p>
          <button className="primary" disabled={busy}>
            {t("Buka tabel", "Open table")}
          </button>
        </form>
      ) : (
        <header>
          <button
            className="outline"
            disabled={busy}
            onClick={() => {
              unlock("");
              set([]);
              report("");
            }}
          >
            <Lock />
            {t("Kunci", "Lock")}
          </button>
          <button
            className="outline"
            aria-label={t("Muat ulang", "Reload")}
            disabled={busy}
            onClick={() => load(key, offset)}
          >
            <RefreshCw />
          </button>
          <button
            disabled={busy}
            className="primary"
            onClick={() => {
              add(true);
              report("");
            }}
          >
            <Plus />
            {title}
          </button>
        </header>
      )}
      {error && !adding && <p role="alert">{error}</p>}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {table.columns.map((c) => (
                <th key={c.name}>
                  {c.name}
                  <br />
                  {c.type}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid
              .getRowModel()
              .rows.slice(0, 20)
              .map((r) => (
                <tr key={r.id}>
                  {r.getVisibleCells().map((c) => {
                    const v = c.getValue();
                    return (
                      <td key={c.id}>
                        {typeof v === "string" ? v : JSON.stringify(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {key && !rows.length && (
        <p>{t("Tidak ada baris yang terlihat.", "No visible rows.")}</p>
      )}
      {key && (
        <header>
          <button
            className="outline"
            disabled={!offset || busy}
            onClick={() => load(key, offset - 20)}
          >
            ← {t("Sebelumnya", "Previous")}
          </button>
          {offset / 20 + 1}
          <button
            className="outline"
            disabled={rows.length < 21 || busy}
            onClick={() => load(key, offset + 20)}
          >
            {t("Berikutnya", "Next")} →
          </button>
        </header>
      )}
      {adding && (
        <Dialog
          title={title}
          close={() => {
            if (!busy) {
              add(false);
              report("");
            }
          }}
        >
          <form onSubmit={insert}>
            {table.columns
              .filter((c) => !c.generated)
              .map((c) => (
                <label key={c.name}>
                  {c.name}
                  <input
                    name={c.name}
                    required={!c.optional}
                    placeholder={c.type}
                  />
                </label>
              ))}
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>
              {t("Simpan", "Save")}
            </button>
          </form>
        </Dialog>
      )}
    </section>
  );
}
