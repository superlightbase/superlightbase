import React, { useState, useEffect, useRef } from "react";
import {
  Activity,
  Pause,
  Play,
  Search,
  ChevronRight,
  Clock3,
  Server,
  TriangleAlert,
  ScrollText,
} from "lucide-react";
import { Dialog, t, english } from "./common";
import "./logs.css";

const locale = english ? "en-GB" : "id-ID";
const time = new Intl.DateTimeFormat(locale, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
  hour12: false,
});
const date = new Intl.DateTimeFormat(locale, {
  dateStyle: "medium",
  timeStyle: "medium",
});
function duration(us) {
  if (us < 1000) return us + " µs";
  return (
    (us / 1000).toLocaleString(locale, { maximumFractionDigits: 2 }) + " ms"
  );
}
const descriptions = {
  200: "OK",
  201: "Created",
  204: "No Content",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  413: "Content Too Large",
  415: "Unsupported Media Type",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};
const hints = {
  400: t(
    "Periksa format dan nilai parameter permintaan.",
    "Check request parameters and format.",
  ),
  401: t(
    "Periksa jenis kredensial dan masa berlaku sesi.",
    "Check the credential type and session expiry.",
  ),
  403: t(
    "Periksa izin role dan kebijakan RLS untuk operasi ini.",
    "Check role permissions and RLS policies for this operation.",
  ),
  404: t(
    "Periksa rute, nama objek, dan akses ke baris yang diminta.",
    "Check the route, object name and access to the requested row.",
  ),
  409: t(
    "Periksa nilai unik, relasi, dan perubahan lain pada data.",
    "Check unique values, references and concurrent changes.",
  ),
  429: t(
    "Tunggu sebelum mengulangi permintaan.",
    "Wait before retrying the request.",
  ),
  503: t(
    "Periksa status Core dan koneksi PostgreSQL.",
    "Check Core status and PostgreSQL connectivity.",
  ),
  504: t(
    "Periksa durasi kueri dan beban database.",
    "Check query duration and database load.",
  ),
};
function Status({ code }) {
  return (
    <span className={"http-status s" + Math.floor(code / 100)}>{code}</span>
  );
}
const pageSize = 15;
export default function Logs({ manager, controls, error, poll, busy }) {
  const { entries, capacity } = manager;
  const [query, search] = useState(""),
    [method, choose] = useState(""),
    [status, filter] = useState(""),
    [paused, pause] = useState(false),
    [page, go] = useState(0),
    [detail, inspect] = useState(null);
  const latest = useRef();
  latest.current = () => {
    if (!busy && !document.hidden) poll();
  };
  useEffect(() => {
    if (paused || detail) return;
    const timer = setInterval(() => latest.current(), 3000);
    return () => clearInterval(timer);
  }, [paused, detail]);
  const methods = [
    ...new Set([...entries.map((e) => e.method), ...(method ? [method] : [])]),
  ].sort();
  const matches = entries.filter(
    (e) =>
      (!method || method === e.method) &&
      (!status || String(e.status).startsWith(status)) &&
      (e.route + " " + e.status + " " + (descriptions[e.status] || ""))
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(matches.length / pageSize)),
    current = Math.min(page, pages - 1);
  const offset = current * pageSize;
  const sorted = matches.map((e) => e.duration_us).sort((a, b) => a - b);
  const metrics = [
    [Activity, t("Permintaan", "Requests"), matches.length],
    [
      TriangleAlert,
      t("Kesalahan 4xx", "Client errors 4xx"),
      matches.filter((e) => e.status >= 400 && e.status < 500).length,
    ],
    [
      Server,
      t("Kesalahan 5xx", "Server errors 5xx"),
      matches.filter((e) => e.status >= 500).length,
    ],
    [
      Clock3,
      t("Durasi p95", "p95 duration"),
      sorted.length
        ? duration(sorted[Math.ceil(sorted.length * 0.95) - 1])
        : "—",
    ],
  ];
  function reset() {
    search("");
    choose("");
    filter("");
    go(0);
  }
  const stopped = paused || !!detail;
  return (
    <div className="logs">
      <section className="card">
        <header>
          <h2>
            <ScrollText />
            {t("Aktivitas API", "API activity")}
          </h2>
          {controls}
        </header>
        <div className="log-summary">
          {metrics.map(([Icon, label, value]) => (
            <div key={label}>
              <span>
                <Icon />
                {label}
              </span>
              <b>{value}</b>
            </div>
          ))}
        </div>
        <div className="log-tools">
          <label>
            <Search />
            <input
              type="search"
              value={query}
              aria-label={t("Cari log", "Search logs")}
              placeholder={t("Cari rute atau status", "Search route or status")}
              onChange={(e) => {
                search(e.target.value);
                go(0);
              }}
            />
          </label>
          <select
            aria-label={t("Metode", "Method")}
            value={method}
            onChange={(e) => {
              choose(e.target.value);
              go(0);
            }}
          >
            <option value="">{t("Semua metode", "All methods")}</option>
            {methods.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <select
            aria-label="Status"
            value={status}
            onChange={(e) => {
              filter(e.target.value);
              go(0);
            }}
          >
            <option value="">{t("Semua status", "All statuses")}</option>
            {[2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}xx
              </option>
            ))}
          </select>
          <button
            className="outline"
            onClick={() => {
              if (paused) {
                poll();
                go(0);
              }
              pause(!paused);
            }}
          >
            {paused ? <Play /> : <Pause />}
            {paused ? t("Lanjutkan", "Resume") : t("Jeda", "Pause")}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="log-meta">
          <span className={stopped || error ? "neutral" : "live"}>
            {error ? (
              "Offline"
            ) : stopped ? (
              t("Dijeda", "Paused")
            ) : (
              <>
                <i />
                Live · 3 {t("dtk", "s")}
              </>
            )}
          </span>
          <span>
            {matches.length} / {entries.length} {t("permintaan", "requests")}
          </span>
          {(query || status || method) && (
            <button onClick={reset}>
              {t("Hapus filter", "Clear filters")}
            </button>
          )}
        </div>
        <div className="log-grid log-head">
          {[
            t("Waktu lokal", "Local time"),
            t("Metode", "Method"),
            t("Rute", "Route"),
            "Status",
            t("Durasi", "Duration"),
          ].map((s) => (
            <span key={s}>{s}</span>
          ))}
        </div>
        {matches.slice(offset, offset + pageSize).map((e) => (
          <button
            className="log-grid log-row"
            key={e.id}
            onClick={() => inspect(e)}
          >
            <time dateTime={e.time}>{time.format(new Date(e.time))}</time>
            <b className={"verb " + e.method}>{e.method}</b>
            <code>{e.route}</code>
            <Status code={e.status} />
            <span>{duration(e.duration_us)}</span>
            <ChevronRight />
          </button>
        ))}
        {!matches.length && (
          <p className="blank">
            {entries.length
              ? t("Tidak ada permintaan yang cocok.", "No matching requests.")
              : t(
                  "Belum ada aktivitas. Permintaan API baru akan muncul di sini.",
                  "No activity yet. New API requests will appear here.",
                )}
          </p>
        )}
        {pages > 1 && (
          <footer>
            <button
              disabled={!current}
              onClick={() => {
                pause(true);
                go(current - 1);
              }}
            >
              ← {t("Sebelumnya", "Previous")}
            </button>
            {current + 1} / {pages}
            <button
              disabled={current + 1 === pages}
              onClick={() => {
                pause(true);
                go(current + 1);
              }}
            >
              {t("Berikutnya", "Next")} →
            </button>
          </footer>
        )}
      </section>
      <p className="log-note">
        {t(
          "Maksimal " +
            capacity +
            " permintaan terakhir dari proses Core ini. Riwayat hilang saat Core dimulai ulang. Rute ditampilkan tanpa nilai parameter.",
          "Last " +
            capacity +
            " requests from this Core process. History resets on restart. Routes omit parameter values.",
        )}
      </p>
      {detail && (
        <Dialog
          title={t("Detail permintaan", "Request details")}
          close={() => inspect(null)}
        >
          <div className="row-id">
            <b>{detail.method}</b>
            <code>{detail.route}</code>
          </div>
          <div className="service">
            Status
            <b>
              <Status code={detail.status} /> {descriptions[detail.status]}
            </b>
          </div>
          <div className="service">
            {t("Waktu lokal", "Local time")}
            <b>{date.format(new Date(detail.time))}</b>
          </div>
          <div className="service">
            {t("Durasi", "Duration")}
            <b>{duration(detail.duration_us)}</b>
          </div>
          {hints[detail.status] && <p>{hints[detail.status]}</p>}
        </Dialog>
      )}
    </div>
  );
}
