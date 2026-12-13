import React, { useRef, useState, useLayoutEffect, useMemo } from "react";
import {
  Plus,
  Minus,
  Maximize,
  LayoutGrid,
  KeyRound,
  Link2,
  GripVertical,
  Table2,
  ArrowRight,
  Columns3,
  MousePointer2,
} from "lucide-react";
import { t } from "./common";
import {
  arrange,
  frame,
  connector,
  zoomAt,
  width,
  height,
  header,
  row,
} from "./geometry.js";
import "./diagram.css";

function Tool({ label, icon: Icon, click }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={click}>
      <Icon />
    </button>
  );
}

export default function Diagram({
  tables,
  links,
  selected,
  select,
  inspect,
  visible,
}) {
  const board = useRef(null),
    touches = useRef(new Map()),
    gesture = useRef(null);
  const [size, resize] = useState({ w: 960, h: 460 });
  const [manual, move] = useState(new Map());
  const [camera, aim] = useState(null);
  const [picked, focus] = useState(null);
  const active =
    links.includes(picked) &&
    (picked.from === selected || picked.to === selected)
      ? picked
      : null;
  const sameKey = (l) =>
    active && l.constraint === active.constraint && l.from === active.from;
  const markedFields = new Set();
  for (const link of links.filter(sameKey)) {
    markedFields.add(link.from + "." + link.column);
    markedFields.add(link.to + "." + link.target);
  }
  const lookup = useMemo(
    () =>
      new Map(
        tables.map((table) => [
          table.name,
          new Map(table.columns.map((c, i) => [c.name, i])),
        ]),
      ),
    [tables],
  );
  const positions = useMemo(() => {
    const map = arrange(tables, links, size.w < 600);
    for (const [name, pos] of manual) if (map.has(name)) map.set(name, pos);
    return map;
  }, [tables, links, size.w, manual]);
  const view = camera || frame(tables, positions, size);
  const { zoom, x, y } = view;
  const center = { x: size.w / 2, y: size.h / 2 };
  const connected = links.filter(
    (l) => l.from === selected || l.to === selected,
  );
  const count = new Set(links.map((l) => l.from + ":" + l.constraint)).size;
  const keys = new Set(links.map((l) => l.from + "." + l.column));
  const highlighted = (l) =>
    active ? sameKey(l) : l.from === selected || l.to === selected;

  useLayoutEffect(() => {
    const el = board.current;
    const observer = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry.contentRect;
      if (w && h) {
        resize({ w, h });
        aim(null);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  function point(e) {
    const rect = board.current.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  useLayoutEffect(() => {
    const el = board.current;
    function wheel(e) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      aim(zoomAt(view, point(e), zoom * Math.exp(-e.deltaY * 0.005)));
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [view]);

  function pair() {
    const [a, b] = touches.current.values();
    return {
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  }
  function start(e) {
    if (e.button !== 0) return;
    const name = e.target.closest("[data-node]")?.dataset.node;
    if (name) {
      select(name);
      focus(null);
    }
    const p = point(e);
    touches.current.set(e.pointerId, p);
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current =
      touches.current.size > 1
        ? { ...pair(), view }
        : { p, view, name, pos: positions.get(name) };
  }
  function drag(e) {
    const state = gesture.current;
    if (!state || !touches.current.has(e.pointerId)) return;
    const p = point(e);
    touches.current.set(e.pointerId, p);
    if (state.mid) {
      const { mid, distance } = pair();
      const v = zoomAt(
        state.view,
        state.mid,
        (state.view.zoom * distance) / state.distance,
      );
      aim({ ...v, x: v.x + mid.x - state.mid.x, y: v.y + mid.y - state.mid.y });
      return;
    }
    const dx = p.x - state.p.x,
      dy = p.y - state.p.y;
    if (!dx && !dy) return;
    if (state.name) {
      aim(state.view);
      move((prev) =>
        new Map(prev).set(state.name, {
          x: state.pos.x + dx / state.view.zoom,
          y: state.pos.y + dy / state.view.zoom,
        }),
      );
    } else aim({ ...state.view, x: state.view.x + dx, y: state.view.y + dy });
  }
  function stop(e) {
    touches.current.delete(e.pointerId);
    gesture.current = null;
  }
  function locate(table) {
    select(table.name);
    focus(null);
    const pos = positions.get(table.name);
    const scale = Math.min(1.2, (size.w - 42) / width);
    aim({
      zoom: scale,
      x: center.x - (pos.x + width / 2) * scale,
      y: Math.max(20, center.y - (height(table) * scale) / 2) - pos.y * scale,
    });
  }
  function keyboard(e, name) {
    const delta = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    }[e.key];
    if (!delta) return;
    e.preventDefault();
    const [dx, dy] = delta.map((n) => n * (e.shiftKey ? 48 : 12));
    if (!name) {
      aim({ ...view, x: x + dx, y: y + dy });
      return;
    }
    select(name);
    focus(null);
    aim(view);
    const pos = positions.get(name);
    move((prev) => new Map(prev).set(name, { x: pos.x + dx, y: pos.y + dy }));
  }
  return (
    <div className="erd" hidden={!visible}>
      <div className="erd-bar">
        <select
          aria-label={t("Fokus tabel", "Focus table")}
          value={selected}
          onChange={(e) =>
            locate(tables.find((v) => v.name === e.target.value))
          }
        >
          {tables.map((v) => (
            <option key={v.name}>{v.name}</option>
          ))}
        </select>
        <span>
          {tables.length} {t("tabel", "tables")} · {count}{" "}
          {t("relasi", count === 1 ? "relationship" : "relationships")}
        </span>
        <div className="erd-tools">
          <Tool
            label={t("Perkecil", "Zoom out")}
            icon={Minus}
            click={() => aim(zoomAt(view, center, zoom / 1.2))}
          />
          <button title="100%" onClick={() => aim(zoomAt(view, center, 1))}>
            {Math.round(zoom * 100)}%
          </button>
          <Tool
            label={t("Perbesar", "Zoom in")}
            icon={Plus}
            click={() => aim(zoomAt(view, center, zoom * 1.2))}
          />
          <Tool
            label={t("Tampilkan semua", "Fit all")}
            icon={Maximize}
            click={() => aim(null)}
          />
          <Tool
            label={t("Susun ulang", "Auto arrange")}
            icon={LayoutGrid}
            click={() => {
              move(new Map());
              aim(null);
            }}
          />
        </div>
      </div>
      <div
        className="erd-board"
        ref={board}
        tabIndex={0}
        role="region"
        aria-label={t("Diagram relasi tabel", "Entity relationship diagram")}
        style={{
          backgroundPosition: x + "px " + y + "px",
          backgroundSize:
            Math.max(10, 20 * zoom) + "px " + Math.max(10, 20 * zoom) + "px",
        }}
        onPointerDown={start}
        onPointerMove={drag}
        onLostPointerCapture={stop}
        onPointerCancel={stop}
        onPointerUp={stop}
        onKeyDown={(e) => {
          if (e.key === "+" || e.key === "=" || e.key === "-") {
            e.preventDefault();
            aim(zoomAt(view, center, zoom * (e.key === "-" ? 1 / 1.2 : 1.2)));
          } else if (e.target === e.currentTarget) keyboard(e);
        }}
      >
        <div
          className="erd-layer"
          style={{
            transform: "translate(" + x + "px," + y + "px) scale(" + zoom + ")",
          }}
        >
          <svg className="erd-wires" aria-hidden="true">
            {links.map((l, i) => {
              const route = connector(
                positions.get(l.from),
                positions.get(l.to),
                lookup.get(l.from).get(l.column),
                lookup.get(l.to).get(l.target),
                i % 3,
              );
              return (
                <g key={i} className={highlighted(l) ? "lit" : ""}>
                  <path d={route.d} />
                  <circle cx={route.start} cy={route.y} r="4" />
                  <polygon points={route.arrow} />
                </g>
              );
            })}
          </svg>
          {tables.map((table, i) => {
            const pos = positions.get(table.name);
            return (
              <div
                key={table.name}
                data-node={table.name}
                className={
                  "erd-node accent" +
                  (i % 4) +
                  (selected === table.name ? " current" : "")
                }
                style={{ width, left: pos.x, top: pos.y }}
              >
                <button
                  style={{ height: header }}
                  aria-pressed={selected === table.name}
                  title={table.name}
                  onClick={() => {
                    select(table.name);
                    focus(null);
                  }}
                  onKeyDown={(e) => keyboard(e, table.name)}
                >
                  <Table2 />
                  <b>{table.name}</b>
                  <GripVertical />
                </button>
                {table.columns.map((c) => {
                  const foreign = keys.has(table.name + "." + c.name);
                  const marked = markedFields.has(table.name + "." + c.name);
                  return (
                    <div
                      className={"erd-field" + (marked ? " marked" : "")}
                      key={c.name}
                      style={{ height: row }}
                      title={c.name + " · " + c.type}
                    >
                      {c.primary ? (
                        <KeyRound aria-label="PK" />
                      ) : foreign ? (
                        <Link2 aria-label="FK" />
                      ) : (
                        <span />
                      )}
                      <b>{c.name}</b>
                      <code>{c.type}</code>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <div className="erd-info">
        <div>
          <MousePointer2 />
          {t(
            "Geser tabel atau kanvas. Gunakan Ctrl + gulir untuk zoom.",
            "Drag tables or canvas. Ctrl + scroll to zoom.",
          )}
        </div>
        <button className="outline" onClick={() => inspect(selected)}>
          <Columns3 />
          {t("Lihat struktur", "View structure")}
        </button>
      </div>
      <div className="erd-links">
        <b>
          <Link2 />
          {t("Relasi", "Relationships")} · {selected}
        </b>
        {!connected.length && (
          <p>
            {t(
              "Tidak ada relasi di antara tabel yang ditampilkan.",
              "No relationships to other displayed tables.",
            )}
          </p>
        )}
        {connected.map((l, i) => (
          <button
            key={i}
            title={l.constraint}
            aria-pressed={!!sameKey(l)}
            onClick={() => {
              focus(sameKey(l) ? null : l);
              aim(null);
            }}
          >
            <code>
              {l.from}.{l.column}
            </code>
            <ArrowRight />
            <code>
              {l.to}.{l.target}
            </code>
          </button>
        ))}
      </div>
    </div>
  );
}
