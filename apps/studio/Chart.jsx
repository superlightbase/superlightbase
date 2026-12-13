import React, { useState } from "react";
import { t, bytes } from "./common";
import { ChevronDown } from "lucide-react";
const clock = (time) => new Date(time).toTimeString().slice(0, 8);
export default function Chart({ history }) {
  const [minutes, range] = useState(1),
    [hover, set] = useState(null);
  const data = history.slice(-minutes * 30 - 1);
  const last = data.at(-1);
  if (!last) return null;
  const values = data.map((d) => d.bytes / 1048576);
  const step = Math.max(
    0.1,
    Math.ceil((Math.max(...values) - Math.min(...values)) * 3.7) / 10,
  );
  const low = Math.max(
    0,
    Math.floor(Math.min(...values) / step) * step - step * 0.2,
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
    <section className="card chart">
      <header>
        <h2>{t("Memori Core", "Core memory")}</h2>
        <label className="select">
          <select
            aria-label={t("Rentang waktu", "Time range")}
            value={minutes}
            onChange={(e) => range(+e.target.value)}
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
        {t("Heap Go", "Go heap")} <b>{bytes(last.bytes)}</b>
      </div>
      <div
        className="plot"
        role="img"
        aria-label={"Go heap " + bytes(last.bytes)}
        onPointerMove={(e) => {
          let r = e.currentTarget.getBoundingClientRect();
          set(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
        }}
        onPointerLeave={() => set(null)}
      >
        {[4, 3, 2, 1, 0].map((i) => (
          <div key={i} className="gridline" style={{ bottom: i * 25 + "%" }}>
            <span>
              {(low + i * step).toFixed(2).replace(".", t(",", "."))} MB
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
            {bytes(data[idx].bytes)}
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
