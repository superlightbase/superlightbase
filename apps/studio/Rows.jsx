import React, { useState, useMemo } from "react";
import { useReactTable, getCoreRowModel } from "@tanstack/react-table";
import { Lock, Plus, RefreshCw, Pencil, Trash2, KeyRound } from "lucide-react";
import { request, Dialog, t } from "./common";

import { identity, editable, changes } from "./row";

function RowDialog({ table, action, busy, error, close, save }) {
  const { row, method, target } = action;
  const deleting = method === "DELETE";
  const [draft, update] = useState(new Map());
  const put = (name, value) =>
    update((previous) => new Map(previous).set(name, value));
  const payload = changes(table.columns, row, draft);
  const title = deleting
    ? t("Hapus baris?", "Delete row?")
    : row
      ? t("Ubah baris", "Edit row")
      : t("Tambah baris", "Add row");
  return (
    <Dialog title={title} close={close}>
      <div className="row-id">
        <b>{table.name}</b>
        {target && <code>{target.label}</code>}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && (deleting || Object.keys(payload).length)) save(payload);
        }}
      >
        {deleting ? (
          <p>
            {t(
              "Baris ini akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.",
              "This row will be permanently deleted. This action cannot be undone.",
            )}
          </p>
        ) : (
          table.columns
            .filter((c) => editable(c, row))
            .map((c) => {
              const name = c.name;
              const value = draft.has(name)
                ? draft.get(name)
                : row
                  ? row[name]
                  : "";
              const input = {
                name,
                placeholder: value === null ? "NULL" : c.type,
                value: value ?? "",
                disabled: busy || value === null,
                required: !row && !c.optional,
                onChange: (e) => put(name, e.target.value),
              };
              return (
                <div className="row-field" key={name}>
                  <label>
                    {name} <small>{c.type}</small>
                    {c.type === "boolean" ? (
                      <select {...input}>
                        <option value="" disabled={!!row}>
                          —
                        </option>
                        <option>true</option>
                        <option>false</option>
                      </select>
                    ) : /^(text|character varying|character)/.test(c.type) ? (
                      <textarea {...input} rows={2} />
                    ) : (
                      <input {...input} />
                    )}
                  </label>
                  {row && c.nullable && (
                    <label className="null-option">
                      <input
                        type="checkbox"
                        checked={value === null}
                        disabled={busy}
                        onChange={(e) =>
                          put(
                            name,
                            e.target.checked ? null : String(row[name] ?? ""),
                          )
                        }
                      />
                      NULL
                    </label>
                  )}
                </div>
              );
            })
        )}
        {error && <p role="alert">{error}</p>}
        <footer className="actions">
          <button
            type="button"
            className="outline"
            disabled={busy}
            onClick={close}
          >
            {t("Batal", "Cancel")}
          </button>
          <button
            className={deleting ? "danger" : "primary"}
            disabled={busy || (!deleting && !Object.keys(payload).length)}
          >
            {deleting
              ? t("Hapus permanen", "Delete permanently")
              : t("Simpan", "Save")}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

export default function Rows({ table }) {
  const [key, unlock] = useState(""),
    [rows, set] = useState([]),
    [offset, page] = useState(0),
    [error, report] = useState(""),
    [busy, wait] = useState(false),
    [action, edit] = useState(null),
    [notice, notify] = useState("");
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
      let result;
      do {
        result = await request(url + "?limit=21&offset=" + start, token);
        if (result.length || !start) break;
        start = start === offset ? Math.max(0, start - 20) : 0;
      } while (true);
      unlock(token);
      set(result);
      page(start);
    } catch (e) {
      report(e.message);
    } finally {
      wait(false);
    }
  }
  function open(method, row) {
    const target = row ? identity(table.columns, row) : null;
    if (row && !target) return;
    report("");
    notify("");
    edit({ method, row, target });
  }
  async function save(payload) {
    const { method, target } = action;
    wait(true);
    report("");
    try {
      await request(url + (target ? "?" + target.query : ""), key, {
        method,
        body: method === "DELETE" ? undefined : JSON.stringify(payload),
      });
      edit(null);
      set([]);
      notify(
        method === "DELETE"
          ? t("Baris dihapus.", "Row deleted.")
          : t("Baris disimpan.", "Row saved."),
      );
      await load(key, method === "POST" ? 0 : offset);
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
              notify("");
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
              open("POST");
            }}
          >
            <Plus />
            {title}
          </button>
        </header>
      )}
      {error && !action && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {table.columns.map((c) => (
                <th key={c.name}>
                  {c.primary && (
                    <KeyRound aria-label="Primary key" className="pk" />
                  )}
                  {c.name}
                  <br />
                  {c.type}
                </th>
              ))}
              {key && <th className="row-tools">{t("Tindakan", "Actions")}</th>}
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
                  <td className="row-tools">
                    {identity(table.columns, r.original) ? (
                      <div className="actions">
                        <button
                          disabled={
                            busy ||
                            !table.columns.some((c) => editable(c, r.original))
                          }
                          aria-label={
                            t("Ubah baris ", "Edit row ") +
                            (offset + r.index + 1)
                          }
                          onClick={() => open("PATCH", r.original)}
                        >
                          <Pencil />
                        </button>
                        <button
                          disabled={busy}
                          className="remove"
                          aria-label={
                            t("Hapus baris ", "Delete row ") +
                            (offset + r.index + 1)
                          }
                          onClick={() => open("DELETE", r.original)}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    ) : (
                      t("Hanya baca", "Read only")
                    )}
                  </td>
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
      {action && (
        <RowDialog
          table={table}
          action={action}
          busy={busy}
          error={error}
          close={() => {
            if (!busy) {
              edit(null);
              report("");
            }
          }}
          save={save}
        />
      )}
    </section>
  );
}
