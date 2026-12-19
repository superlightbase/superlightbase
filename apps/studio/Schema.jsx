import Migrations, { Preview } from "./Migrations";
import React, { useState } from "react";
import {
  Table2,
  Workflow,
  KeyRound,
  Link2,
  Plus,
  Trash2,
  ChevronRight,
  ArrowRight,
} from "lucide-react";
import { Dialog, t } from "./common";
import "./schema.css";
import Diagram from "./Diagram.jsx";

const types = [
  "text",
  "integer",
  "bigint",
  "uuid",
  "numeric",
  "boolean",
  "date",
  "timestamp with time zone",
];
const accessLabels = {
  private: t("Privat", "Private"),
  read: t("Aplikasi · baca", "App · read"),
  write: t("Aplikasi · baca dan tulis", "App · read and write"),
};
const newTable = t("Buat tabel", "Create table");
const newField = t("Tambah kolom", "Add column");
const namePattern = "[a-z_][a-z0-9_]{0,62}";
const blank = () => ({
  name: "",
  type: "text",
  primary: false,
  auto: false,
  nullable: true,
  reference: "",
});
function labels(table) {
  return (
    [table.app && "API key", table.user && "JWT", table.rls && "RLS"]
      .filter(Boolean)
      .join(" · ") || t("Tanpa API", "No API")
  );
}

function Form({ tables, existing, close, busy, error, save, reset, validate }) {
  const adding = !!existing;
  const [name, rename] = useState(existing?.name || ""),
    [access, grant] = useState("private"),
    [review, preview] = useState(false);
  const [columns, set] = useState(
    adding
      ? [blank()]
      : [
          {
            ...blank(),
            name: "id",
            type: "bigint",
            primary: true,
            auto: true,
            nullable: false,
          },
        ],
  );
  const refs = tables.flatMap((table) => {
    const keys = table.columns.filter((c) => c.primary);
    if (
      keys.length !== 1 ||
      table.rls ||
      (adding && existing.other_grants) ||
      ((adding ? existing.app : access !== "private") && !table.app) ||
      !types.includes(keys[0].type) ||
      !new RegExp("^" + namePattern + "$").test(keys[0].name)
    )
      return [];
    return [{ id: table.name + "." + keys[0].name, type: keys[0].type }];
  });
  function change(i, patch) {
    set(
      columns.map((c, j) => {
        if (i === j) return { ...c, ...patch };
        if (patch.primary && c.primary)
          return { ...c, primary: false, auto: false };
        return c;
      }),
    );
  }
  const names = columns.map((c) => c.name);
  const problem = columns.some(
    (c) => c.reference && !refs.some((r) => r.id === c.reference),
  )
    ? t(
        "Hapus relasi privat sebelum mengaktifkan akses API.",
        "Remove private references before enabling API access.",
      )
    : !adding && tables.some((x) => x.name === name)
      ? t("Nama tabel sudah digunakan.", "Table name already exists.")
      : new Set(names).size !== names.length ||
          existing?.columns.some((c) => names.includes(c.name))
        ? t("Nama kolom harus unik.", "Column names must be unique.")
        : columns.some((c) => c.name.startsWith("pg_"))
          ? t("Awalan pg_ dicadangkan.", "The pg_ prefix is reserved.")
          : "";
  const action = adding ? newField : newTable;
  const draft = { table: name, columns, ...(!adding ? { access } : {}) };
  return (
    <Dialog
      close={close}
      title={review ? t("Tinjau perubahan", "Review changes") : action}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || problem) return;
          if (review) save({ ...draft, plan: review.plan }, adding);
          else validate(draft, adding, preview);
        }}
      >
        {review ? (
          <div className="review">
            <h3>slb_api.{name}</h3>
            <p>
              {adding
                ? t(
                    "Baris yang ada tetap tersimpan. Nilai awal kolom baru adalah NULL. Izin akses tabel tetap berlaku.",
                    "Existing rows are preserved. The new column starts as NULL and inherits table permissions.",
                  )
                : accessLabels[access]}
            </p>
            <Preview plan={review} busy={busy} />
            {!adding && (
              <p>
                {access === "private"
                  ? t(
                      "Tabel hanya muncul di pengelola skema. Akses API tidak diberikan.",
                      "Visible in the schema manager only. No API access granted.",
                    )
                  : access === "read"
                    ? t(
                        "Kunci aplikasi dapat membaca semua baris.",
                        "The app key can read all rows.",
                      )
                    : t(
                        "Kunci aplikasi dapat membaca, menambah, mengubah, dan menghapus semua baris.",
                        "The app key can read, insert, update and delete all rows.",
                      )}
              </p>
            )}
          </div>
        ) : (
          <>
            {adding ? (
              <p>
                slb_api.<b>{name}</b> ·{" "}
                {t("Kolom baru menerima NULL.", "The new column allows NULL.")}
              </p>
            ) : (
              <div className="pair">
                <label>
                  {t("Nama tabel", "Table name")}
                  <input
                    name="table"
                    required
                    value={name}
                    pattern={namePattern}
                    maxLength={63}
                    placeholder="products"
                    onChange={(e) => rename(e.target.value)}
                  />
                </label>
                <label>
                  {t("Akses API", "API access")}
                  <select
                    name="access"
                    value={access}
                    onChange={(e) => grant(e.target.value)}
                  >
                    {Object.entries(accessLabels).map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <p>
              {t(
                "Gunakan huruf kecil, angka dan garis bawah. Nama tidak boleh diawali angka.",
                "Use lowercase letters, digits and underscores. Start with a letter or underscore.",
              )}
            </p>
            {columns.map((c, i) => (
              <fieldset key={i}>
                <legend>
                  {t("Kolom", "Column")} {i + 1}
                </legend>
                <div className="pair">
                  <label>
                    {t("Nama kolom", "Column name")}
                    <input
                      required
                      name={"column" + i}
                      pattern={namePattern}
                      maxLength={63}
                      value={c.name}
                      placeholder="name"
                      onChange={(e) => change(i, { name: e.target.value })}
                    />
                  </label>
                  <label>
                    {t("Tipe data", "Data type")}
                    <select
                      name={"type" + i}
                      value={c.type}
                      disabled={!!c.reference}
                      onChange={(e) =>
                        change(i, {
                          type: e.target.value,
                          auto:
                            c.primary &&
                            ["integer", "bigint", "uuid"].includes(
                              e.target.value,
                            ),
                        })
                      }
                    >
                      {types.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="flags">
                  {!adding && (
                    <>
                      <label>
                        <input
                          type="radio"
                          checked={c.primary}
                          name="primary"
                          onChange={() =>
                            change(i, { primary: true, nullable: false })
                          }
                        />
                        Primary key
                      </label>
                      {!c.primary && (
                        <label>
                          <input
                            type="checkbox"
                            checked={c.nullable}
                            onChange={(e) =>
                              change(i, { nullable: e.target.checked })
                            }
                          />
                          NULL
                        </label>
                      )}
                      {c.primary &&
                        ["bigint", "integer", "uuid"].includes(c.type) &&
                        !c.reference && (
                          <label>
                            <input
                              type="checkbox"
                              checked={c.auto}
                              onChange={(e) =>
                                change(i, { auto: e.target.checked })
                              }
                            />
                            {t("Otomatis", "Automatic")}
                          </label>
                        )}
                    </>
                  )}
                  {!c.primary && !adding && (
                    <button
                      type="button"
                      aria-label={
                        t("Hapus kolom draf ", "Remove draft column ") + (i + 1)
                      }
                      onClick={() => set(columns.filter((_, j) => j !== i))}
                    >
                      <Trash2 />
                    </button>
                  )}
                </div>
                {(refs.length > 0 || c.reference) && (
                  <label>
                    Foreign key
                    <select
                      name={"ref" + i}
                      value={c.reference}
                      onChange={(e) => {
                        const ref = refs.find((x) => x.id === e.target.value);
                        change(i, {
                          reference: e.target.value,
                          type: ref?.type || c.type,
                          auto: false,
                        });
                      }}
                    >
                      <option value="">
                        {t("Tanpa relasi", "No reference")}
                      </option>
                      {c.reference &&
                        !refs.some((x) => x.id === c.reference) && (
                          <option disabled value={c.reference}>
                            {c.reference} · {t("Privat", "Private")}
                          </option>
                        )}
                      {refs.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.id} · {x.type}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </fieldset>
            ))}
            {!adding && (
              <button
                type="button"
                disabled={columns.length >= 24}
                className="outline"
                onClick={() => set([...columns, blank()])}
              >
                <Plus />
                {newField}
              </button>
            )}
          </>
        )}
        {(problem || error) && <p role="alert">{problem || error}</p>}
        <footer>
          <button
            disabled={busy}
            type="button"
            onClick={() => {
              if (review) {
                preview(false);
                reset();
              } else close();
            }}
          >
            {review ? t("Kembali", "Back") : t("Batal", "Cancel")}
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || !!problem}
          >
            {busy
              ? t("Memproses…", "Processing…")
              : review
                ? t("Backup dan terapkan", "Back up and apply")
                : t("Tinjau", "Review")}
            <ArrowRight />
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

export default function Schema({
  readOnly = false,
  migrations,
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
}) {
  const [diagram, setDiagram] = useState(true);
  const [selected, select] = useState(""),
    [modal, edit] = useState(null);
  const tables = manager.tables;
  const table = tables.find((x) => x.name === selected) || tables[0];
  const close = () => {
    if (!busy) {
      edit(null);
      report("");
    }
  };
  function open(mode) {
    notify("");
    report("");
    edit(mode);
  }
  function validate(draft, adding, preview) {
    perform(async (valid) => {
      const { data } = await api(
        "schema/preview",
        adding ? "PATCH" : "POST",
        draft,
      );
      if (valid()) preview(data);
    });
  }
  function save(draft, adding) {
    perform(async (valid) => {
      const { data } = await api("schema", adding ? "PATCH" : "POST", draft);
      if (!valid()) return;
      edit(null);
      select(draft.table);
      refresh();
      notify(
        (adding
          ? t("Kolom ditambahkan.", "Column added.")
          : t("Tabel dibuat.", "Table created.")) +
          " Backup " +
          data.backup,
      );
      await reload(valid);
    });
  }
  return (
    <div className="schema">
      {migrations ? (
        <Migrations
          {...{
            manager,
            controls,
            busy,
            error,
            notice,
            open,
            perform,
            api,
            notify,
            report,
            refresh,
            reload,
          }}
          editing={!!modal}
        />
      ) : (
        <section className="card">
          <header>
            <h2>slb_api</h2>
            {controls}
            {!readOnly && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => open("new")}
              >
                <Plus />
                {newTable}
              </button>
            )}
          </header>
          {notice && <p role="status">{notice}</p>}
          {!modal && error && <p role="alert">{error}</p>}
          {!table ? (
            <p className="blank">
              {t(
                "Belum ada tabel yang bisa dikelola.",
                "No manageable tables yet.",
              )}
            </p>
          ) : (
            <>
              <div className="erd-switch">
                <button aria-pressed={diagram} onClick={() => setDiagram(true)}>
                  <Workflow />
                  Diagram ERD
                </button>
                <button
                  aria-pressed={!diagram}
                  onClick={() => setDiagram(false)}
                >
                  <Table2 />
                  {t("Struktur", "Structure")}
                </button>
              </div>
              <Diagram
                key={JSON.stringify(
                  tables.map((t) => [t.name, t.columns.length]),
                )}
                tables={tables}
                links={manager.links}
                selected={table.name}
                select={select}
                visible={diagram}
                inspect={(name) => {
                  select(name);
                  setDiagram(false);
                }}
              />
              {!diagram && (
                <div className="catalog">
                  <nav aria-label={t("Daftar tabel", "Tables")}>
                    {tables.map((x) => (
                      <button
                        key={x.name}
                        aria-current={x === table ? "true" : undefined}
                        onClick={() => {
                          select(x.name);
                          notify("");
                          report("");
                        }}
                      >
                        <Table2 />
                        {x.name}
                        <ChevronRight />
                      </button>
                    ))}
                  </nav>
                  <select
                    className="pick-table"
                    aria-label={t("Pilih tabel", "Select table")}
                    value={table.name}
                    onChange={(e) => {
                      select(e.target.value);
                      notify("");
                      report("");
                    }}
                  >
                    {tables.map((x) => (
                      <option key={x.name}>{x.name}</option>
                    ))}
                  </select>
                  <div className="structure">
                    <header>
                      <div>
                        <h2>{table.name}</h2>
                        <p>{labels(table)}</p>
                      </div>
                      {!readOnly && (
                        <button
                          className="outline"
                          disabled={busy}
                          onClick={() => open(table)}
                        >
                          <Plus />
                          {newField}
                        </button>
                      )}
                    </header>
                    <div className="scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>{t("Kolom", "Column")}</th>
                            <th>{t("Tipe", "Type")}</th>
                            <th>{t("Aturan", "Constraints")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {table.columns.map((c) => (
                            <tr key={c.name}>
                              <td>
                                <b>{c.name}</b>
                                {c.reference && (
                                  <span>
                                    <Link2 />
                                    {c.reference}
                                  </span>
                                )}
                              </td>
                              <td>{c.type}</td>
                              <td>
                                {c.primary && (
                                  <span>
                                    <KeyRound /> PK
                                  </span>
                                )}
                                {c.auto && <small>Auto</small>}
                                <small>
                                  {c.nullable ? "NULL" : "NOT NULL"}
                                </small>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}
      {modal && (
        <Form
          tables={tables}
          existing={modal === "new" ? null : modal}
          close={close}
          busy={busy}
          error={error}
          save={save}
          validate={validate}
          reset={() => report("")}
        />
      )}
    </div>
  );
}
