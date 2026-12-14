import React, { useEffect, useRef, useState } from "react";
import {
  Radio,
  Plug,
  Unplug,
  Trash2,
  ChevronRight,
  Pause,
  Play,
  Activity,
} from "lucide-react";
import { t, english } from "./common";
import "./realtime.css";

const reasons = {
  4401: t(
    "Kunci atau sesi tidak valid atau kedaluwarsa.",
    "Invalid or expired key or session.",
  ),
  4403: t(
    "Tabel tidak tersedia untuk kredensial ini.",
    "This credential cannot access the table.",
  ),
  4409: t(
    "Data melebihi batas Realtime. Pilih tabel yang lebih kecil.",
    "Realtime size limit reached. Choose a smaller table.",
  ),
  4429: t(
    "Kuota kunci habis. Coba lagi nanti.",
    "Key quota reached. Try again later.",
  ),
};
const types = ["INSERT", "UPDATE", "DELETE"];
export default function Realtime({ tables }) {
  const [table, select] = useState(tables[0]?.name || "");
  const [status, setStatus] = useState("idle");
  const [mode, setMode] = useState("");
  const [error, report] = useState("");
  const [events, update] = useState([]);
  const [filter, choose] = useState("");
  const [paused, pause] = useState(false);
  const [count, total] = useState(0);
  const socket = useRef(null);
  const history = useRef([]);
  const frozen = useRef(false);
  const sequence = useRef(0);
  const live = status === "live",
    connected = status !== "idle";
  const selected = tables.find((v) => v.name === table);
  function clear() {
    history.current = [];
    update([]);
    total(0);
    frozen.current = false;
    pause(false);
  }
  function stop() {
    const old = socket.current;
    socket.current = null;
    old?.close();
    clear();
    setStatus("idle");
    report("");
  }
  useEffect(
    () => () => {
      const old = socket.current;
      socket.current = null;
      old?.close();
    },
    [],
  );
  function start(e) {
    e.preventDefault();
    if (!selected || socket.current) return;
    const field = e.currentTarget.elements.token;
    let credential = field.value.trim();
    if (!credential) return;
    field.value = "";
    clear();
    report("");
    choose("");
    setStatus("opening");
    const ws = new WebSocket(
      (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        "/realtime/v1",
    );
    socket.current = ws;
    ws.onopen = () => {
      if (socket.current !== ws) return;
      ws.send(JSON.stringify({ table, token: credential, status: true }));
      credential = "";
    };
    ws.onclose = (e) => {
      credential = "";
      if (socket.current !== ws) return;
      stop();
      report(
        reasons[e.code] ||
          t(
            "Koneksi terputus. Sambungkan kembali.",
            "Connection closed. Connect again.",
          ),
      );
    };
    ws.onmessage = ({ data }) => {
      if (socket.current !== ws) return;
      const event = JSON.parse(data, (_, value, context) =>
        typeof value === "number" && JSON.rawJSON && context?.source
          ? JSON.rawJSON(context.source)
          : value,
      );
      if (event.type === "READY" || event.type === "MODE") {
        setMode(event.mode);
        setStatus("live");
        return;
      }
      if (!types.includes(event.type)) return;
      const time = new Date().toLocaleTimeString(english ? "en-GB" : "id-ID", {
        hour12: false,
      });
      history.current = [
        { ...event, time, id: ++sequence.current },
        ...history.current.slice(0, 99),
      ];
      if (!frozen.current) update(history.current);
      total((n) => n + 1);
    };
  }
  function toggle() {
    frozen.current = !frozen.current;
    pause(frozen.current);
    if (!frozen.current) update(history.current);
  }
  const visible = events.filter((e) => !filter || filter === e.type);
  return (
    <section className="card realtime">
      <header>
        <Radio />
        <h2>Realtime Inspector</h2>
        <span role="status" className={live ? "good" : "neutral"}>
          {live
            ? t("Terhubung", "Connected")
            : connected
              ? t("Menghubungkan…", "Connecting…")
              : t("Terputus", "Disconnected")}
        </span>
      </header>
      <form onSubmit={start}>
        <label>
          {t("Tabel", "Table")}
          <select
            value={table}
            onChange={(e) => {
              select(e.target.value);
              report("");
            }}
            disabled={connected || !tables.length}
          >
            {tables.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        {!connected ? (
          <>
            <label>
              {t("Kunci aplikasi atau JWT", "Application key or JWT")}
              <input
                type="password"
                name="token"
                autoComplete="off"
                required
                placeholder={t("Tempel kredensial", "Paste credential")}
              />
            </label>
            <button type="submit" className="primary" disabled={!selected}>
              <Plug />
              {t("Hubungkan", "Connect")}
            </button>
          </>
        ) : (
          <>
            <div className="rt-count">
              <Activity />
              {live && (
                <span className={mode === "notify" ? "good" : "neutral"}>
                  {mode === "notify" ? "LISTEN / NOTIFY" : "Polling"}
                </span>
              )}
              {count} {t("perubahan", "changes")} ·{" "}
              {selected?.rls
                ? t("RLS aktif", "RLS enabled")
                : t("RLS nonaktif", "RLS disabled")}
            </div>
            <button type="button" className="outline" onClick={stop}>
              <Unplug />
              {t("Putuskan", "Disconnect")}
            </button>
          </>
        )}
      </form>
      {error && <p role="alert">{error}</p>}
      <div className="rt-tools">
        <div>
          {["", ...types].map((type) => (
            <button
              key={type}
              aria-pressed={filter === type}
              onClick={() => choose(type)}
            >
              {type || t("Semua", "All")}
            </button>
          ))}
        </div>
        <button className="outline" disabled={!live} onClick={toggle}>
          {paused ? <Play /> : <Pause />}
          {paused ? t("Lanjutkan", "Resume") : t("Jeda tampilan", "Pause view")}
        </button>
        <button className="outline" disabled={!count} onClick={clear}>
          <Trash2 />
          {t("Bersihkan", "Clear")}
        </button>
      </div>
      {paused && (
        <p role="status">
          {t(
            "Tampilan dijeda. Perubahan baru tetap diterima.",
            "View paused. New changes are still received.",
          )}
        </p>
      )}
      {!visible.length ? (
        <div className="rt-empty">
          <Radio />
          <h3>
            {!tables.length
              ? t("Belum ada tabel API", "No API tables")
              : live
                ? filter
                  ? t("Belum ada event yang cocok", "No matching events")
                  : t("Menunggu perubahan", "Waiting for changes")
                : t("Pantau perubahan tabel", "Watch table changes")}
          </h3>
          <p>
            {live
              ? t(
                  "Ubah data dari tab lain atau melalui API untuk melihat event di sini.",
                  "Edit data in a second tab or via the API to see events here.",
                )
              : t(
                  "Pilih tabel dan gunakan kredensial dengan izin SELECT. Token admin tidak berlaku.",
                  "Select a table and use a credential with SELECT access. Admin tokens are not accepted.",
                )}
          </p>
        </div>
      ) : (
        visible.map((event) => (
          <details key={event.id}>
            <summary>
              <ChevronRight />
              <time>{event.time}</time>
              <span className={"rt-" + event.type}>{event.type}</span>
              <code>{JSON.stringify(event.key)}</code>
            </summary>
            <pre>{JSON.stringify(event.record ?? event.key, null, 2)}</pre>
          </details>
        ))
      )}
      <footer>
        {live &&
          (mode === "notify"
            ? t(
                "Notifikasi PostgreSQL dan pemeriksaan ulang tiap 3 detik.",
                "PostgreSQL notifications with a 3-second safety check.",
              )
            : t("Pemeriksaan tiap detik.", "Checks every second."))}{" "}
        {t(
          "100 event terakhir · Maksimal 500 baris terlihat. DELETE juga bisa berarti baris keluar dari cakupan RLS.",
          "Latest 100 events · Up to 500 visible rows. DELETE can also mean a row left your RLS scope.",
        )}
      </footer>
    </section>
  );
}
