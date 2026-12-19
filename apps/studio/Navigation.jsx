import React, { useState, useEffect, useRef } from "react";
import {
  ArrowRight,
  Table2,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Layers,
  Search,
} from "lucide-react";
import { t, Dialog } from "./common";
import BrandMark from "./BrandMark";
import { useTheme } from "./Theme";

const groups = [
  [t("Proyek", "Project"), ["home", "metrics"]],
  ["Database", ["tables", "schema", "sql", "migrations"]],
  [
    t("Layanan", "Services"),
    ["auth", "storage", "realtime", "webhooks", "agents"],
  ],
  [t("Operasional", "Operations"), ["logs", "security", "backups"]],
  [t("Pengembang", "Development"), ["developer", "docs"]],
  [t("Pribadi", "Personal"), ["account", "settings"]],
];
const closeText = t("Tutup menu", "Close menu");
export function Sidebar({
  pages,
  page,
  menu,
  open,
  compact,
  collapse,
  version,
  error,
}) {
  const { dark } = useTheme();
  const panel = useRef(null);
  const label = compact
    ? t("Perluas navigasi", "Expand navigation")
    : t("Ringkas navigasi", "Collapse navigation");
  useEffect(() => {
    if (!menu) return;
    const large = matchMedia("(min-width: 981px)");
    const resize = () => {
      if (large.matches) open(false);
    };
    const el = panel.current;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    large.addEventListener("change", resize);
    (el.querySelector("[aria-current]") || el.querySelector("button")).focus();
    return () => {
      large.removeEventListener("change", resize);
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [menu, open]);
  useEffect(() => {
    if (page === "home") {
      panel.current.querySelector("nav").scrollTop = 0;
      return;
    }
    if (!menu)
      panel.current
        .querySelector("[aria-current]")
        ?.scrollIntoView({ block: "nearest" });
  }, [page, menu, compact]);
  return (
    <>
      {menu && (
        <div className="shade" onClick={() => open(false)} aria-hidden="true" />
      )}
      <aside
        ref={panel}
        id="studio-nav"
        className={menu ? "open" : ""}
        aria-label={t("Navigasi Studio", "Studio navigation")}
        role={menu ? "dialog" : undefined}
        aria-modal={menu || undefined}
      >
        <div className="nav-brand">
          <a
            href="#home"
            className="brand"
            aria-label="Superlightbase Studio"
            onClick={() => open(false)}
          >
            <BrandMark size={32} light={dark} />
            <div>
              Superlightbase<span>Studio</span>
            </div>
          </a>
          <button
            className="menu"
            aria-label={closeText}
            onClick={() => open(false)}
          >
            <X />
          </button>
        </div>
        <nav>
          {groups.map(([title, keys]) => {
            const entries = keys.filter((k) => pages[k]);
            if (!entries.length) return null;
            return (
              <div className="nav-section" key={title}>
                <h3>{title}</h3>
                {entries.map((k) => {
                  const [name, Icon] = pages[k];
                  return (
                    <a
                      href={"#" + k}
                      key={k}
                      title={name}
                      aria-label={name}
                      aria-current={page === k ? "page" : undefined}
                      onClick={() => open(false)}
                    >
                      <Icon />
                      <span>{name}</span>
                    </a>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <div className="version">
          <Layers />
          <span>Core {version && "v" + version}</span>
          <i className={error ? "bad" : ""} />
          <button
            className="side-switch"
            title={label}
            aria-label={label}
            aria-expanded={!compact}
            onClick={() => collapse(!compact)}
          >
            {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
        </div>
      </aside>
    </>
  );
}
export function MobileNav({ pages, page, open }) {
  const keys = ["home", pages.tables ? "tables" : "account", "metrics"];
  return (
    <div
      className="mobile-links"
      role="navigation"
      aria-label={t("Pintasan", "Shortcuts")}
    >
      {keys.map((k) => {
        const [name, Icon] = pages[k];
        return (
          <a
            key={k}
            aria-current={page === k ? "page" : undefined}
            href={"#" + k}
          >
            <Icon />
            {name}
          </a>
        );
      })}
      <button
        aria-controls="studio-nav"
        onClick={() => open(true)}
        aria-current={!keys.includes(page) ? "page" : undefined}
      >
        <Menu />
        {t("Lainnya", "More")}
      </button>
    </div>
  );
}
export function Finder({ pages, tables, close, title }) {
  const [query, type] = useState("");
  const [index, highlight] = useState(0);
  const list = useRef(null);
  const results = [
    ...Object.entries(pages),
    ...(pages.tables ? tables : []).map((row) => [
      "tables/" + row.name,
      [row.name, Table2],
    ]),
  ].filter(([id, [name]]) =>
    (name + " " + id).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const current = Math.min(index, results.length - 1);
  useEffect(() => {
    list.current?.children[current]?.scrollIntoView({ block: "nearest" });
  }, [current, query]);
  function keys(e) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (!results.length) return;
    if (e.key === "Enter") {
      e.preventDefault();
      location.hash = results[current][0];
      close();
    }
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      highlight(
        (current + (e.key === "ArrowDown" ? 1 : -1) + results.length) %
          results.length,
      );
    }
  }
  return (
    <Dialog title={title} close={close}>
      <div className="finder">
        <label>
          <Search />
          <input
            autoFocus
            type="search"
            role="combobox"
            aria-controls="destinations"
            aria-expanded="true"
            aria-activedescendant={current >= 0 ? "dest-" + current : undefined}
            aria-label={title}
            placeholder={
              pages.tables
                ? t("Cari halaman atau tabel", "Find pages or tables")
                : t("Cari halaman", "Find pages")
            }
            value={query}
            onChange={(e) => {
              type(e.target.value);
              highlight(0);
            }}
            onKeyDown={keys}
          />
        </label>
        <div id="destinations" ref={list} role="listbox" aria-label={title}>
          {results.map(([id, [name, Icon]], i) => (
            <button
              key={id}
              id={"dest-" + i}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={current === i}
              onClick={() => {
                location.hash = id;
                close();
              }}
            >
              <Icon />
              <span>{name}</span>
              {id.startsWith("tables/") && <small>{t("Tabel", "Table")}</small>}
              <ArrowRight />
            </button>
          ))}
        </div>
        {!results.length && (
          <p role="status">
            {t(
              "Tidak ada hasil. Coba kata lain.",
              "No matches. Try another search.",
            )}
          </p>
        )}
      </div>
    </Dialog>
  );
}
