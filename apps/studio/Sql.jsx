import React, { useState, useRef, useEffect } from "react";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { autocompletion } from "@codemirror/autocomplete";
import { sql, PostgreSQL } from "@codemirror/lang-sql";
import { syntaxHighlighting } from "@codemirror/language";
import { classHighlighter } from "@lezer/highlight";
import {
  Play,
  History,
  BookOpen,
  Table2,
  ShieldCheck,
  Lock,
  Terminal,
  Trash2,
} from "lucide-react";
import { t, request, Dialog } from "./common";
import "./sql.css";

function example(table) {
  return table ? "SELECT *\nFROM slb_api." + table.name + "\nLIMIT 50;" : "";
}

function Editor({ view, tables, run, changed }) {
  const mount = useRef(null);
  const callbacks = useRef();
  callbacks.current = { run, changed };
  const schema = JSON.stringify(
    Object.fromEntries(
      tables.map((x) => [x.name, x.columns.map((c) => c.name)]),
    ),
  );
  useEffect(() => {
    const editor = new EditorView({
      parent: mount.current,
      doc:
        view.current?.state.doc.toString() ??
        example(tables.find((x) => x.app) || tables[0]),
      extensions: [
        EditorView.contentAttributes.of({
          "aria-label": "SQL",
          spellcheck: "false",
        }),
        lineNumbers(),
        highlightActiveLine(),
        history(),
        EditorView.lineWrapping,
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              callbacks.current.run();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        sql({
          dialect: PostgreSQL,
          schema: { slb_api: JSON.parse(schema) },
          defaultSchema: "slb_api",
          upperCaseKeywords: true,
        }),
        syntaxHighlighting(classHighlighter),
        autocompletion(),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) callbacks.current.changed();
        }),
      ],
    });
    view.current = editor;
    return () => editor.destroy();
  }, [schema]);
  return <div className="code" ref={mount} />;
}

export default function Sql({ tables }) {
  const view = useRef(),
    input = useRef();
  const [recent, record] = useState([]),
    [modal, show] = useState(""),
    [result, set] = useState(null),
    [error, report] = useState(""),
    [busy, wait] = useState(false);
  function reset() {
    set(null);
    report("");
  }
  function restore(text) {
    const editor = view.current;
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: text },
    });
    show("");
    editor.focus();
  }
  async function run() {
    if (busy) return;
    reset();
    const text = view.current.state.doc.toString().trim();
    if (!text) {
      report(t("Masukkan satu kueri SELECT.", "Enter one SELECT query."));
      view.current.focus();
      return;
    }
    const token = input.current.value.trim();
    if (!token) {
      input.current.focus();
      report(
        t(
          "Masukkan kunci API aplikasi atau JWT pengguna.",
          "Enter your app API key or user JWT.",
        ),
      );
      return;
    }
    const start = performance.now();
    wait(true);
    try {
      const data = await request("/studio/query", token, {
        method: "POST",
        body: JSON.stringify({ sql: text }),
      });
      record((old) => [text, ...old.filter((s) => s !== text)].slice(0, 20));
      if (view.current.state.doc.toString().trim() === text)
        set({ ...data, ms: Math.round(performance.now() - start) });
    } catch (e) {
      report(e.message);
    } finally {
      wait(false);
    }
  }
  const title = t("Riwayat", "History");
  const samples = t("Contoh kueri", "Examples");
  const placeholder = t("Kunci API atau JWT", "API key or JWT");
  return (
    <div className="sql">
      <section className="card">
        <header>
          <span className="live">
            <ShieldCheck />
            {t("Hanya baca", "Read only")}
          </span>
          <button onClick={() => show("samples")}>
            <BookOpen />
            {samples}
          </button>
          <button onClick={() => show("recent")}>
            <History />
            {title} ({recent.length})
          </button>
        </header>
        <Editor tables={tables} view={view} run={run} changed={reset} />
        <footer>
          <input
            type="password"
            autoComplete="off"
            ref={input}
            disabled={busy}
            aria-label={placeholder}
            placeholder={placeholder}
            onChange={reset}
            onKeyDown={(e) => {
              if (e.key === "Enter") run();
            }}
          />
          <button
            className="outline"
            disabled={busy}
            onClick={() => {
              input.current.value = "";
              record([]);
              reset();
              input.current.focus();
            }}
          >
            <Lock />
            {t("Kunci", "Lock")}
          </button>
          <button className="primary" disabled={busy} onClick={run}>
            <Play />
            {busy ? t("Memproses…", "Running…") : t("Jalankan", "Run")}{" "}
            <kbd>⌘ / Ctrl ↵</kbd>
          </button>
        </footer>
      </section>
      <section className="card output" aria-live="polite">
        <header>
          <h2>
            <Table2 />
            {t("Hasil kueri", "Query results")}
          </h2>
          {result && (
            <span>
              {result.rows.length} {t("baris", "rows")} · {result.ms} ms
            </span>
          )}
        </header>
        {error ? (
          <p role="alert">{error}</p>
        ) : result ? (
          <>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    {result.columns.map((name) => (
                      <th key={name}>{name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, i) => (
                    <tr key={i}>
                      {result.columns.map((c) => (
                        <td key={c}>
                          {row[c] === null ? (
                            <em>NULL</em>
                          ) : typeof row[c] === "string" ? (
                            row[c]
                          ) : (
                            JSON.stringify(row[c])
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!result.rows.length && (
              <p>
                {t(
                  "Kueri berhasil. Tidak ada baris yang cocok.",
                  "Query succeeded. No matching rows.",
                )}
              </p>
            )}
          </>
        ) : (
          <div className="empty">
            <Terminal />
            <p>
              {busy
                ? t("Menunggu PostgreSQL…", "Waiting for PostgreSQL…")
                : t(
                    "Jalankan SELECT untuk melihat hasil di sini.",
                    "Run a SELECT to see results here.",
                  )}
            </p>
          </div>
        )}
      </section>
      <details className="card">
        <summary>{t("Sintaks dan batasan", "Syntax and limits")}</summary>
        <p>
          {t(
            "Satu SELECT dari tabel slb_api. Pilih *, nama kolom, atau COUNT(*). Gunakan WHERE dengan AND, ORDER BY, LIMIT (1–100, bawaan 50), dan OFFSET. Gunakan tanda petik tunggal untuk teks. JOIN dan perubahan data tidak tersedia.",
            "One SELECT on an slb_api table. Select *, column names or COUNT(*). Use WHERE with AND, ORDER BY, LIMIT (1–100, default 50), and OFFSET. Use single quotes for text. Joins and writes are unavailable.",
          )}
        </p>
        <p>
          WHERE · = &lt;&gt; != &lt; &lt;= &gt; &gt;= LIKE ILIKE IS NULL IS NOT
          NULL
        </p>
        <p>
          {t(
            "Kunci menghapus kredensial, hasil, dan riwayat. Teks editor tetap terbuka.",
            "Lock clears credentials, results and history. Editor text stays open.",
          )}
        </p>
      </details>
      {modal && (
        <Dialog
          title={modal === "recent" ? title : samples}
          close={() => show("")}
        >
          {modal === "recent" ? (
            <>
              <p>
                {t(
                  "20 kueri berhasil terakhir selama editor terbuka.",
                  "Last 20 successful queries while the editor is open.",
                )}
              </p>
              {!recent.length ? (
                <p>{t("Riwayat masih kosong.", "History is empty.")}</p>
              ) : (
                <button onClick={() => record([])}>
                  <Trash2 />
                  {t("Hapus riwayat", "Clear history")}
                </button>
              )}
              {recent.map((s) => (
                <button key={s} className="snippet" onClick={() => restore(s)}>
                  <code>{s}</code>
                </button>
              ))}
            </>
          ) : (
            <>
              <p>
                {t(
                  "Pilih contoh untuk mengganti teks editor. Gunakan Ctrl/⌘ + Z untuk mengurungkan.",
                  "Select an example to replace the editor text. Undo with Ctrl/⌘ + Z.",
                )}
              </p>
              {!tables.length && (
                <p>{t("Belum ada tabel API.", "No API tables yet.")}</p>
              )}
              {tables.map((table) => (
                <div key={table.name}>
                  <h3>
                    {table.name} · {table.app ? "API key" : "JWT"}
                  </h3>
                  {[
                    example(table),
                    "SELECT COUNT(*) FROM slb_api." + table.name + ";",
                  ].map((s) => (
                    <button
                      className="snippet"
                      key={s}
                      onClick={() => restore(s)}
                    >
                      <code>{s}</code>
                    </button>
                  ))}
                </div>
              ))}
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
