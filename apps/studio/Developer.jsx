import React, { useState, useEffect, useRef } from "react";
import {
  Check,
  Copy,
  Play,
  Terminal,
  Braces,
  CodeXml,
  ArrowUpRight,
} from "lucide-react";
import { t } from "./common";
import { example, schemaTypes } from "./sdkExample";
import "./developer.css";

function CopyButton({ text }) {
  const [state, set] = useState("");
  useEffect(() => {
    set("");
  }, [text]);
  useEffect(() => {
    if (state) {
      const timer = setTimeout(() => set(""), 2500);
      return () => clearTimeout(timer);
    }
  }, [state]);
  return (
    <button
      type="button"
      className="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set("ok");
        } catch {
          set("error");
        }
      }}
      aria-live="polite"
    >
      {state === "ok" ? <Check /> : <Copy />}
      {state === "ok"
        ? t("Tersalin", "Copied")
        : state === "error"
          ? t("Salin manual", "Copy manually")
          : t("Salin", "Copy")}
    </button>
  );
}
const install = "npm install ./superlightbase-sdk-0.7.0.tgz";

function Playground({ path, app }) {
  const [result, set] = useState(null);
  const [busy, loading] = useState(false);
  const pending = useRef();
  useEffect(() => () => pending.current?.abort(), []);
  async function run(e) {
    e.preventDefault();
    const field = e.currentTarget.elements.credential;
    const token = field.value.trim();
    if (!token || busy) return;
    field.value = "";
    const controller = new AbortController();
    pending.current = controller;
    const timer = setTimeout(() => controller.abort(), 15000);
    loading(true);
    set(null);
    const start = performance.now();
    try {
      const response = await fetch(path, {
        headers: { Authorization: "Bearer " + token },
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      });
      const raw = await response.text();
      const body = JSON.parse(raw, (_, v, ctx) =>
        typeof v === "number" && ctx?.source && JSON.rawJSON
          ? JSON.rawJSON(ctx.source)
          : v,
      );
      set({
        ok: response.ok,
        status: response.status,
        ms: Math.round(performance.now() - start),
        body: JSON.stringify(body, null, 2),
      });
    } catch {
      set({
        ok: false,
        body: t(
          "Permintaan gagal. Periksa koneksi dan coba lagi.",
          "Request failed. Check the connection and try again.",
        ),
      });
    } finally {
      clearTimeout(timer);
      loading(false);
    }
  }
  return (
    <section className="card devPanel">
      <header>
        <h2>
          <Braces />
          API Playground
        </h2>
        <span className="devTag">{t("Hanya baca", "Read only")}</span>
      </header>
      <div className="devEndpoint">
        <b>GET</b>
        <code>{path}</code>
      </div>
      <form onSubmit={run}>
        <label>
          {app
            ? t("Kunci aplikasi atau JWT", "App key or JWT")
            : t("JWT pengguna", "User JWT")}
          <input
            name="credential"
            type="password"
            autoComplete="off"
            required
            pattern=".*\S.*"
            placeholder={app ? "SLB_API_KEY / JWT" : "SLB_ACCESS_TOKEN"}
            disabled={busy}
          />
        </label>
        <button className="primary" disabled={busy}>
          <Play />
          {busy ? t("Memuat…", "Loading…") : t("Jalankan", "Run")}
        </button>
      </form>
      <p>
        {t(
          "Kredensial dihapus dari kolom saat dikirim dan tidak disimpan.",
          "Credentials are cleared on submit and never saved.",
        )}
      </p>
      <div className="devResult" aria-live="polite">
        <header>
          <h3>{t("Respons", "Response")}</h3>
          {result && (
            <>
              <span className={result.ok ? "devTag" : "devError"}>
                {result.status}{" "}
                {result.ms !== undefined && " · " + result.ms + " ms"}
              </span>
              <button onClick={() => set(null)}>
                {t("Bersihkan", "Clear")}
              </button>
            </>
          )}
        </header>
        {result ? (
          <pre tabIndex={0}>{result.body}</pre>
        ) : (
          <p>
            {busy
              ? t("Menunggu respons…", "Waiting for response…")
              : t(
                  "Jalankan kueri untuk melihat hasil JSON.",
                  "Run the query to see the JSON result.",
                )}
          </p>
        )}
      </div>
    </section>
  );
}
export default function Developer({ tables }) {
  const [name, choose] = useState("");
  const [lang, switchTo] = useState("JavaScript");
  const [order, sort] = useState("");
  const [direction, direct] = useState("asc");
  const [limit, take] = useState("5");
  const table = tables.find((v) => v.name === name) || tables[0];
  const columns =
    table?.columns.filter((c) => /^[a-z_][a-z0-9_]{0,62}$/.test(c.name)) || [];
  const active = columns.some((c) => c.name === order) ? order : "";
  const query =
    table &&
    example(
      table,
      location.origin,
      { order: active, direction, limit },
      lang === "TypeScript",
    );
  const schema = lang === "Schema";
  const code = schema ? schemaTypes(tables) : query?.code;
  return (
    <div className="devCenter">
      <section className="card devInstall">
        <div>
          <h2>
            <Terminal />
            SDK 0.7.0 · Node.js 22+
          </h2>
          <p>
            {t(
              "Jalankan npm pack di packages/sdk, lalu salin arsip ke proyek aplikasi.",
              "Run npm pack in packages/sdk, then copy the archive to your app.",
            )}
          </p>
        </div>
        <div>
          <code>{install}</code>
          <CopyButton text={install} />
        </div>
      </section>
      {!table ? (
        <section className="card devPanel">
          <p>{t("Belum ada tabel API.", "No API tables yet.")}</p>
          <a href="#schema">
            {t("Buka Skema", "Open Schema")}
            <ArrowUpRight />
          </a>
        </section>
      ) : (
        <>
          <div className="card devFilters">
            <label>
              {t("Tabel", "Table")}
              <select
                value={table.name}
                onChange={(e) => {
                  choose(e.target.value);
                  sort("");
                  direct("asc");
                }}
              >
                {tables.map((v) => (
                  <option key={v.name}>{v.name}</option>
                ))}
              </select>
            </label>
            <label>
              {t("Urutkan menurut", "Order by")}
              <select value={active} onChange={(e) => sort(e.target.value)}>
                <option value="">Primary key</option>
                {columns.map((c) => (
                  <option key={c.name}>{c.name}</option>
                ))}
              </select>
            </label>
            <label>
              {t("Urutan", "Direction")}
              <select
                value={direction}
                disabled={!active}
                onChange={(e) => direct(e.target.value)}
              >
                <option value="asc">{t("Naik", "Ascending")}</option>
                <option value="desc">{t("Turun", "Descending")}</option>
              </select>
            </label>
            <label>
              {t("Batas baris", "Row limit")}
              <select value={limit} onChange={(e) => take(e.target.value)}>
                {[1, 5, 10, 25, 50, 100].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="devGrid">
            <section className="card devPanel">
              <header>
                <h2>
                  <CodeXml />
                  {t("Kode SDK", "SDK code")}
                </h2>
                <CopyButton text={code} />
              </header>
              <div className="devSwitch">
                {["JavaScript", "TypeScript", "Schema"].map((v) => (
                  <button
                    key={v}
                    aria-pressed={lang === v}
                    onClick={() => switchTo(v)}
                  >
                    {v === "Schema" ? t("Tipe skema", "Schema types") : v}
                  </button>
                ))}
              </div>
              <pre tabIndex={0}>{code}</pre>
              <p>
                {schema
                  ? t(
                      "Tipe baris untuk seluruh tabel API. Tipe yang tidak dikenali memakai unknown.",
                      "Row types for all API tables. Unrecognized types use unknown.",
                    )
                  : table.app
                    ? t(
                        "Gunakan kunci aplikasi hanya di server.",
                        "Keep the app key on your server.",
                      )
                    : t(
                        "Tabel ini memerlukan JWT pengguna.",
                        "This table requires a user JWT.",
                      )}
              </p>
            </section>
            <Playground
              key={query.path + table.app}
              path={query.path}
              app={table.app}
            />
          </div>
        </>
      )}
    </div>
  );
}
