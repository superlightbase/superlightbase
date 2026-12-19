import React, { useState } from "react";
import { t } from "./common";
import { ChevronDown } from "lucide-react";
const clock = (time) => new Date(time).toTimeString().slice(0, 8);
export default function Chart({
  history,
  performance = false,
  overview = false,
}) {
  const [series, select] = useState(performance ? "rps" : "bytes");
  const label = {
    rps: t("Permintaan API", "API requests"),
    cpu_pct: "CPU Core",
    p95_ms: t("Latensi P95", "P95 latency"),
    error_pct: "HTTP 5xx",
    bytes: t("Heap Go", "Go heap"),
  }[series];
  const unit = {
    rps: "req/s",
    p95_ms: "ms",
    error_pct: "%",
    cpu_pct: "%",
    bytes: "MiB",
  }[series];
  const format = (d) =>
    series === "bytes"
      ? (d.bytes / 1048576).toFixed(2).replace(".", t(",", ".")) + " MiB"
      : (d[series] ?? 0).toFixed(2).replace(".", t(",", ".")) + " " + unit;
  const [minutes, range] = useState(1),
    [hover, set] = useState(null);
  const data = history.slice(-minutes * 30 - 1);
  const last = data.at(-1);
  if (!last) return null;
  const values = data.map((d) =>
    series === "bytes" ? d.bytes / 1048576 : (d[series] ?? 0),
  );
  const step = Math.max(
    0.1,
    Math.ceil((Math.max(...values) - Math.min(...values)) * 3) / 10,
  );
  const low = Math.max(
    0,
    Math.min(...values) -
      (4 * step - (Math.max(...values) - Math.min(...values))) / 2,
  );
  const points = values.map((v, i) => [
    (1000 * i) / Math.max(1, data.length - 1),
    200 - ((v - low) * 50) / step,
  ]);
  const line = "M" + points.map((p) => p.join(" ")).join(" L");
  const idx =
    hover === null
      ? points.length - 1
      : Math.round(hover * (points.length - 1));
  const [x, y] = points[idx];
  return (
    <section
      className={
        "card chart performanceChart" + (overview ? " overview-chart" : "")
      }
    >
      <header>
        <h2>
          {performance
            ? t("Performa", "Performance")
            : t("Aktivitas Core", "Core activity")}
        </h2>
        {(performance || overview) && (
          <label className="select">
            <select
              aria-label={t("Metrik grafik", "Chart metric")}
              value={series}
              onChange={(e) => {
                set(null);
                select(e.target.value);
              }}
            >
              <option value="rps">{t("Permintaan API", "API requests")}</option>
              <option value="p95_ms">{t("Latensi P95", "P95 latency")}</option>
              <option value="error_pct">HTTP 5xx (%)</option>
              <option value="cpu_pct">CPU Core</option>
              <option value="bytes">{t("Heap Go", "Go heap")}</option>
            </select>
            <ChevronDown />
          </label>
        )}
        <label className="select">
          <select
            aria-label={t("Rentang waktu", "Time range")}
            value={minutes}
            onChange={(e) => {
              set(null);
              range(+e.target.value);
            }}
          >
            {[1, 5, 15].map((n) => (
              <option key={n} value={n}>
                {n} {t("menit terakhir", n === 1 ? "minute" : "minutes")}
              </option>
            ))}
          </select>
          <ChevronDown />
        </label>
      </header>
      <div className="legend">
        <i />
        {label} <b>{format(last)}</b>
      </div>
      <div
        className="plot"
        role="slider"
        tabIndex={0}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={idx + 1}
        aria-valuetext={clock(data[idx].time) + " " + format(data[idx])}
        onBlur={() => set(null)}
        onKeyDown={(e) => {
          const position = {
            ArrowLeft: idx - 1,
            ArrowRight: idx + 1,
            Home: 0,
            End: points.length - 1,
          }[e.key];
          if (typeof position !== "number") return;
          e.preventDefault();
          set(
            Math.max(0, Math.min(1, position / Math.max(1, points.length - 1))),
          );
        }}
        aria-label={label}
        onPointerMove={(e) => {
          let r = e.currentTarget.getBoundingClientRect();
          set(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
        }}
        onPointerLeave={() => set(null)}
      >
        {[4, 3, 2, 1, 0].map((i) => (
          <div key={i} className="gridline" style={{ bottom: i * 25 + "%" }}>
            <span>
              {(low + i * step).toFixed(2).replace(".", t(",", "."))} {unit}
            </span>
          </div>
        ))}
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none">
          <defs>
            <linearGradient id="fill" x2="0" y2="1">
              <stop stopColor="#377dfb" stopOpacity=".29" />
              <stop offset="1" stopColor="#377dfb" stopOpacity=".015" />
            </linearGradient>
          </defs>
          <path
            d={line + " L1000 200 L0 200 Z"}
            fill={data.length > 1 ? "url(#fill)" : "none"}
          />
          <path
            d={line}
            fill="none"
            stroke="#3478ff"
            vectorEffect="non-scaling-stroke"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
        </svg>
        <i style={{ left: x / 10 + "%", top: y / 2 + "%" }} />
        {hover !== null && (
          <output
            style={{ left: "clamp(52px," + x / 10 + "%, calc(100% - 52px))" }}
          >
            {clock(data[idx].time)}
            <br />
            {format(data[idx])}
          </output>
        )}
        <footer>
          {Array.from({ length: Math.min(data.length, 5) }, (_, i) => (
            <span key={i}>
              {clock(
                data[
                  Math.round(
                    (i * (data.length - 1)) / Math.min(4, data.length - 1 || 1),
                  )
                ].time,
              )}
            </span>
          ))}
        </footer>
      </div>
    </section>
  );
}
