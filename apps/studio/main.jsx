import { ThemeProvider, ThemeButton, ThemeSelect } from "./Theme";
import { Sidebar, MobileNav, Finder } from "./Navigation";
import Account, { Portrait } from "./Account";
import { UserRound } from "lucide-react";
import Login, { SignOut } from "./Login";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  LayoutDashboard,
  Table2,
  Users,
  Activity,
  BookOpen,
  CodeXml,
  Settings,
  Database,
  ChevronRight,
  RefreshCw,
  Server,
  ArrowRight,
  ShieldCheck,
  ShieldOff,
  Network,
  HardDrive,
  Radio,
  Bot,
  Webhook,
  Archive,
  Clock3,
  Search,
  PanelLeft,
  Layers,
  Plug,
  Terminal,
  ScrollText,
  History,
  Workflow as SchemaIcon,
} from "lucide-react";
import "@fontsource-variable/inter/index.css";
import "./style.css";
import "./workspace.css";
import { request, t, bytes, english } from "./common";
import Chart from "./Chart";
import Rows from "./Rows";
import Developer from "./Developer";
import Realtime from "./Realtime";
const Admin = React.lazy(() => import("./Admin"));
const Setup = React.lazy(() => import("./Setup"));
const Sql = React.lazy(() => import("./Sql"));

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true } },
});
const navigation = {
  home: [t("Ringkasan", "Overview"), LayoutDashboard],
  tables: [t("Tabel", "Tables"), Table2],
  schema: [t("Skema", "Schema"), SchemaIcon],
  migrations: [t("Migrasi", "Migrations"), History],
  sql: [t("Editor SQL", "SQL Editor"), Terminal],
  auth: [t("Autentikasi", "Authentication"), Users],
  metrics: [t("Metrik", "Metrics"), Activity],
  realtime: ["Realtime", Radio],
  storage: ["Storage", HardDrive],
  agents: [t("Agen AI", "AI Agents"), Bot],
  webhooks: ["Webhooks", Webhook],
  security: [t("Keamanan", "Security"), ShieldCheck],
  backups: [t("Backup", "Backups"), Archive],
  logs: ["Log Explorer", ScrollText],
  developer: ["Developer Center", CodeXml],
  docs: [t("Dokumentasi API", "API docs"), BookOpen],
  account: [t("Akun saya", "My account"), UserRound],
  settings: [t("Pengaturan", "Settings"), Settings],
};
function usePoll(url, interval) {
  return useQuery({
    queryKey: [url],
    queryFn: () => request(url),
    refetchInterval: interval,
  });
}
function StorageUsage() {
  const { data, isError } = usePoll("/studio/admin/storage/usage", 30000);
  if (isError)
    return (
      <p role="alert">
        {t("Statistik storage tidak tersedia.", "Storage usage unavailable.")}
      </p>
    );
  if (!data) return null;
  const item = (u) => bytes(u.size) + " · " + u.count + t(" berkas", " files");
  return (
    <>
      {data.capacity > 0 && data.free / data.capacity < 0.1 && (
        <p role="alert">
          {t(
            "Ruang kosong disk lokal di bawah 10%.",
            "Less than 10% local disk space remaining.",
          )}
        </p>
      )}
      <Details
        title={t("Penggunaan storage", "Storage usage")}
        items={[
          [t("Lokal", "Local"), item(data.local)],
          [
            "S3",
            data.provider
              ? item(data.cloud)
              : t("Belum diatur", "Not configured"),
          ],
          ...(data.other.count
            ? [[t("Target lain", "Other targets"), item(data.other)]]
            : []),
          [
            t("Ruang disk tersisa", "Free disk space"),
            data.free == null ? "—" : bytes(data.free),
          ],
        ]}
      />
    </>
  );
}
function Status({ error, info, health, metrics, uptime }) {
  const duration = [
    Math.floor(uptime / 3600),
    Math.floor(uptime / 60) % 60,
    uptime % 60,
  ]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
  return (
    <section className="card status">
      <header>
        <h2>{t("Status sistem", "System status")}</h2>
        <span className="live">
          <i className={error ? "bad" : ""} />
          {error ? "Offline" : "Live"}
        </span>
      </header>
      {[
        [Server, "Core", "v" + health.version],
        [Database, "PostgreSQL", info.postgres],
        [
          Activity,
          t("Latensi P95", "P95 latency"),
          metrics.api.samples
            ? metrics.api.p95_ms.toLocaleString(english ? "en" : "id", {
                maximumFractionDigits: 2,
              }) + " ms"
            : "—",
        ],
        [Clock3, "Uptime", duration],
      ].map(([Icon, label, value]) => (
        <div className="service" key={label}>
          <Icon />
          {label}
          <b>{value}</b>
        </div>
      ))}
      <a href="#metrics">
        {t("Lihat metrik", "View metrics")}
        <ArrowRight />
      </a>
    </section>
  );
}
function Cards({ items, links = [] }) {
  return (
    <div className="cards">
      {items.map(([Icon, label, value, unit], i) => (
        <div key={label} className={"card stat c" + i}>
          <div>
            <Icon />
          </div>
          <span>
            {links[i] ? (
              <a href={"#" + links[i]}>
                {label}
                <ChevronRight />
              </a>
            ) : (
              label
            )}
          </span>
          <strong>
            {value} <small>{unit}</small>
          </strong>
        </div>
      ))}
    </div>
  );
}
function Tables({ tables, short }) {
  const [search, set] = useState("");
  const result = tables
    .filter((x) => x.name.includes(search.toLowerCase()))
    .slice(0, short ? 5 : undefined);
  return (
    <section className="card list">
      <header>
        <h2>
          {t("Tabel database", "Database tables")}{" "}
          <small>{tables.length}</small>
        </h2>
        {short ? (
          <a href="#tables">
            {t("Lihat semua", "View all")}
            <ArrowRight />
          </a>
        ) : (
          <input
            placeholder={t("Cari tabel", "Search tables")}
            aria-label={t("Cari tabel", "Search tables")}
            value={search}
            onChange={(e) => set(e.target.value)}
          />
        )}
      </header>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {[
                t("Nama tabel", "Table name"),
                t("Kolom", "Columns"),
                t("Ukuran", "Size"),
                "Row Level Security",
                "",
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.map((row) => (
              <tr
                key={row.name}
                onClick={() => (location.hash = "tables/" + row.name)}
              >
                <td>
                  <a href={"#tables/" + row.name}>
                    <Table2 />
                    {row.name}
                  </a>
                </td>
                <td>{row.columns.length}</td>
                <td>{bytes(row.size)}</td>
                <td>
                  {row.rls ? (
                    <span className="good">
                      <ShieldCheck />
                      {t("Aktif", "Enabled")}
                    </span>
                  ) : (
                    <span className="neutral">
                      <ShieldOff />
                      {t("Nonaktif", "Disabled")}
                    </span>
                  )}
                </td>
                <td>
                  <ChevronRight />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!result.length && (
        <p>
          {tables.length
            ? t("Tabel tidak ditemukan", "No matches")
            : t(
                "Belum ada tabel dengan izin SELECT di slb_api.",
                "No tables with SELECT grants in slb_api.",
              )}
        </p>
      )}
    </section>
  );
}
function Details({ title, items }) {
  return (
    <section className="card details">
      <h2>{title}</h2>
      {items.map(([k, v]) => (
        <div className="service" key={k}>
          {k}
          <b>{v}</b>
        </div>
      ))}
    </section>
  );
}
function Readiness({ state, showPanel }) {
  if (!state) return null;
  const checks = [
    [
      "PostgreSQL",
      state.database,
      t(
        "Periksa koneksi dan proses PostgreSQL.",
        "Check the PostgreSQL process and connection.",
      ),
    ],
    [
      t("Storage lokal", "Local storage"),
      state.local,
      t(
        "Periksa volume, ruang kosong dan izin direktori.",
        "Check the volume, free space and directory permissions.",
      ),
    ],
    [
      "S3",
      state.s3,
      t(
        "Periksa koneksi dan izin HeadBucket di Storage.",
        "Check connectivity and HeadBucket permissions in Storage.",
      ),
    ],
  ];
  const stale = state.status === "stale";
  const time = (value) => new Date(value).toLocaleTimeString();
  return (
    <>
      {stale && (
        <p role="alert">
          {t(
            "Status layanan kedaluwarsa. Periksa proses Core.",
            "Service status is stale. Check the Core process.",
          )}
        </p>
      )}
      {!stale &&
        checks
          .filter(([, status]) => status === "unavailable")
          .map(([label, , hint]) => (
            <p role="alert" key={label}>
              <strong>{label}</strong> · {hint}
            </p>
          ))}
      {showPanel && (
        <section className="card readiness">
          <h2>{t("Kesiapan layanan", "Service readiness")}</h2>
          {checks.map(([label, status]) => (
            <span key={label}>
              {label}
              <b data-check={stale ? "stale" : status}>
                {stale
                  ? "—"
                  : status === "disabled"
                    ? t("Nonaktif", "Disabled")
                    : status === "ok"
                      ? t("Siap", "Ready")
                      : status === "unavailable"
                        ? t("Gagal", "Failed")
                        : t("Memeriksa", "Checking")}
              </b>
            </span>
          ))}
          {state.status !== "starting" && (
            <small>
              {t("Diperiksa", "Checked")} {time(state.checked_at)}
              {state.s3_checked_at && " · S3 " + time(state.s3_checked_at)}
            </small>
          )}
        </section>
      )}
    </>
  );
}
function App() {
  const account = useQuery({
    queryKey: ["studio-account"],
    queryFn: () => request("/studio/admin/account"),
  });
  if (!account.data)
    return account.isError ? (
      <div role="alert">
        <button onClick={() => account.refetch()}>
          {t("Muat ulang akun", "Retry account")}
        </button>
        <SignOut />
      </div>
    ) : (
      <p role="status">{t("Memuat akun…", "Loading account…")}</p>
    );
  return <Workspace me={account.data} refreshAccount={account.refetch} />;
}
function Workspace({ me, refreshAccount }) {
  const pages = Object.fromEntries(
    Object.entries(navigation).filter(([key]) => {
      if (["owner", "admin"].includes(me.role)) return true;
      if (["home", "metrics", "account", "settings", "docs"].includes(key))
        return true;
      return (
        me.role === "developer" &&
        ["schema", "logs", "tables", "sql", "realtime", "developer"].includes(
          key,
        )
      );
    }),
  );

  const [hash, route] = useState(location.hash),
    [menu, open] = useState(false),
    [find, search] = useState(null),
    [compact, setCompact] = useState(localStorage.studioSidebar === "compact");
  function collapse(value) {
    setCompact(value);
    localStorage.studioSidebar = value ? "compact" : "full";
  }
  useEffect(() => {
    document.documentElement.lang = english ? "en" : "id";
    const change = () => {
      route(location.hash);
      open(false);
      search(null);
      window.scrollTo(0, 0);
    };
    const keys = (e) => {
      if (e.key === "Escape") open(false);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (document.querySelector("dialog[open]")) return;
        open(false);
        search("");
      }
    };
    window.addEventListener("hashchange", change);
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("hashchange", change);
      window.removeEventListener("keydown", keys);
    };
  }, []);
  const [id, name] = hash.slice(1).split("/");
  const page = Object.hasOwn(pages, id) ? id : "home";
  const [title] = pages[page];
  useEffect(() => {
    document.title = title + " · Superlightbase Studio";
  }, [title]);
  const overview = usePoll("/studio/overview", 15000),
    live = usePoll("/studio/live", 2000),
    health = usePoll("/health", 10000),
    metrics = usePoll("/metrics", 5000);
  const info = overview.data,
    m = metrics.data,
    h = health.data,
    l = live.data;
  const selected = info?.tables.find((v) => v.name === name);
  const ready = info && m && h && l;
  const error = [overview, live, health, metrics].some((x) => x.isError);
  const refresh = () => client.invalidateQueries();
  const adminRefresh = React.useRef(null);

  const cards = ready && (
    <Cards
      links={[
        "metrics",
        pages.tables && "tables",
        pages.auth && "auth",
        "metrics",
      ]}
      items={[
        [
          Database,
          t("Ukuran database", "Database size"),
          ...bytes(info.size).split(" "),
        ],
        [Table2, t("Tabel API", "API tables"), info.tables.length],
        [Users, t("Pengguna", "Users"), info.users],
        [
          Plug,
          t("Koneksi terbuka", "Open connections"),
          m.db_open,
          "/ " + m.db_max,
        ],
      ]}
    />
  );
  const searchText = t("Cari di Studio", "Search Studio");
  return (
    <>
      <div className={"workspace" + (compact ? " compact" : "")}>
        <Sidebar
          {...{ pages, page, menu, open, compact, collapse, error }}
          version={h?.version}
        />
        <main inert={menu}>
          <div className="bar">
            <button
              className="menu"
              aria-label="Menu"
              aria-expanded={menu}
              aria-controls="studio-nav"
              onClick={() => open(true)}
            >
              <PanelLeft />
            </button>
            <Database />
            <b>{info?.project || info?.name || "Superlightbase"}</b>
            <span className="live">
              <i className={error ? "bad" : ""} />
              {error ? "Offline" : t("Lokal", "Local")}
            </span>
            <button
              className="search"
              aria-label={searchText}
              onClick={() => search("")}
            >
              <Search />
              <span>{searchText}…</span>
              <kbd>
                {/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}
              </kbd>
            </button>
            <ThemeButton />
            <SignOut />
            <a className="avatar" aria-label={pages.account[0]} href="#account">
              <Portrait me={me} />
            </a>
          </div>
          <article>
            <div className="heading">
              <div>
                {page === "tables" && selected && (
                  <a href="#tables">← {title}</a>
                )}
                <h1>{page === "tables" && selected ? name : title}</h1>
                {page === "home" && (
                  <p>
                    {t(
                      "Pantau kesehatan dan aktivitas database Anda.",
                      "Monitor database health and activity.",
                    )}
                  </p>
                )}
              </div>
              <button
                aria-label={t("Segarkan", "Refresh")}
                className="outline refresh-button"
                disabled={overview.isFetching}
                onClick={() => {
                  if (page === "account") refreshAccount();
                  refresh();
                  adminRefresh.current?.();
                }}
              >
                <RefreshCw />
                <span>{t("Segarkan", "Refresh")}</span>
              </button>
            </div>
            {!live.isError && (
              <Readiness state={l?.readiness} showPanel={page === "metrics"} />
            )}
            {error &&
              (live.isError || l?.readiness?.database !== "unavailable") && (
                <p role="alert">
                  {t(
                    "Koneksi terputus. Memeriksa kembali secara otomatis.",
                    "Disconnected. Retrying automatically.",
                  )}
                </p>
              )}
            {!ready && !error && (
              <p>{t("Memuat Studio…", "Loading Studio…")}</p>
            )}
            {ready && (
              <>
                {page === "home" && (
                  <>
                    {cards}
                    <div className="split">
                      <Chart history={l.history} overview />
                      <Status
                        error={error}
                        info={info}
                        health={h}
                        metrics={m}
                        uptime={l.uptime}
                      />
                    </div>
                    {pages.tables && <Tables tables={info.tables} short />}
                  </>
                )}
                {page === "tables" &&
                  (selected ? (
                    <Rows key={name} table={selected} />
                  ) : (
                    <Tables tables={info.tables} />
                  ))}
                {page === "sql" && (
                  <React.Suspense
                    fallback={<p>{t("Memuat editor…", "Loading editor…")}</p>}
                  >
                    <Sql tables={info.tables} />
                  </React.Suspense>
                )}
                {page === "realtime" && <Realtime tables={info.tables} />}
                {page === "metrics" && (
                  <>
                    <Cards
                      items={[
                        [
                          Activity,
                          t("Permintaan API", "API requests"),
                          l.history.at(-1)?.rps ?? 0,
                          "req/s",
                        ],
                        [
                          Clock3,
                          t("Latensi P95", "P95 latency"),
                          m.api.samples ? m.api.p95_ms.toFixed(1) : "—",
                          "ms",
                        ],
                        [
                          Layers,
                          "CPU Core",
                          l.history.at(-1)?.cpu_pct ?? 0,
                          "%",
                        ],
                        [
                          Network,
                          t("Koneksi sibuk", "Busy connections"),
                          m.db_in_use,
                          "/ " + m.db_max,
                        ],
                      ]}
                    />
                    <Chart performance history={l.history} />
                    <div className="perfPanels">
                      <Details
                        title="HTTP API"
                        items={[
                          [
                            t("Total permintaan", "Total requests"),
                            m.api.requests,
                          ],
                          [
                            t("Sampel P95", "P95 samples"),
                            m.api.samples + " / 512",
                          ],
                          ["HTTP 4xx", m.api.client_errors],
                          ["HTTP 5xx", m.api.server_errors],
                        ]}
                      />
                      <Details
                        title={t("Antrean Core", "Core queue")}
                        items={[
                          [
                            t("Sedang menunggu", "Waiting now"),
                            m.transaction_queue.waiting,
                          ],
                          [
                            t("Total antrean", "Total waits"),
                            m.transaction_queue.wait_count,
                          ],
                          [
                            t("Rerata tunggu", "Average wait"),
                            m.transaction_queue.wait_count
                              ? (
                                  m.transaction_queue.wait_ms /
                                  m.transaction_queue.wait_count
                                ).toFixed(2) + " ms"
                              : "—",
                          ],
                          [
                            t("Total waktu", "Total wait time"),
                            (m.transaction_queue.wait_ms / 1000).toFixed(2) +
                              " s",
                          ],
                        ]}
                      />
                      <Details
                        title={"PostgreSQL " + info.postgres}
                        items={[
                          [t("Terbuka", "Open"), m.db_open + " / " + m.db_max],
                          [t("Menganggur", "Idle"), m.db_idle],
                          [t("Total antrean", "Total waits"), m.db_wait_count],
                          [
                            t("Rerata tunggu", "Average wait"),
                            m.db_wait_count
                              ? (m.db_wait_ms / m.db_wait_count).toFixed(2) +
                                " ms"
                              : "—",
                          ],
                        ]}
                      />
                      <Details
                        title="Realtime"
                        items={[
                          [
                            t("Langganan", "Subscriptions"),
                            m.realtime.subscriptions + " / " + m.realtime.limit,
                          ],
                          [
                            t("Pesan terkirim", "Events sent"),
                            m.realtime.events,
                          ],
                          [
                            t("Mode", "Mode"),
                            m.realtime.listening ? "NOTIFY" : "Polling",
                          ],
                          [
                            t("Sambung ulang", "Reconnects"),
                            m.realtime.reconnects,
                          ],
                        ]}
                      />
                    </div>
                    <StorageUsage />
                    <p className="performanceNote">
                      {t(
                        "Grafik diperbarui setiap 2 detik. HTTP 5xx menunjukkan persentase galat server per interval. Ukuran berkas berdasarkan metadata Core, diperbarui setiap 30 detik. CPU 100% setara satu inti. P95 memakai hingga 512 permintaan terakhir ke REST, Auth, Storage dan API agen. Antrean Core mencakup transaksi REST dan kueri Studio setelah autentikasi. PostgreSQL mencatat waktu tunggu koneksi semua layanan. Penghitung dimulai saat Core aktif.",
                        "Chart updates every 2 seconds. HTTP 5xx shows the percentage of server errors per interval. File sizes use Core metadata refreshed every 30 seconds. CPU 100% equals one core. P95 uses up to 512 recent REST, Auth, Storage and agent API requests. The Core queue covers REST transactions and Studio queries after authentication. PostgreSQL pool waits include all services. Counters start with Core.",
                      )}{" "}
                      · {m.goroutines} goroutines · CPU{" "}
                      {m.cpu_seconds_total.toFixed(2)} s
                    </p>
                  </>
                )}
                {(page === "auth" ||
                  page === "schema" ||
                  page === "migrations" ||
                  page === "logs" ||
                  page === "agents" ||
                  page === "webhooks" ||
                  page === "security" ||
                  page === "backups" ||
                  page === "storage") && (
                  <React.Suspense
                    fallback={<p role="status">{t("Memuat…", "Loading…")}</p>}
                  >
                    <Admin
                      readOnly={me.role === "developer"}
                      key={page}
                      schema={page === "schema" || page === "migrations"}
                      migrations={page === "migrations"}
                      logs={page === "logs"}
                      storage={page === "storage"}
                      agents={page === "agents"}
                      webhooks={page === "webhooks"}
                      security={page === "security"}
                      backups={page === "backups"}
                      info={info}
                      refresh={refresh}
                      refreshRef={adminRefresh}
                    />
                  </React.Suspense>
                )}
                {page === "account" && (
                  <Account me={me} refresh={refreshAccount} />
                )}
                {page === "settings" && (
                  <>
                    <Details
                      title="Studio"
                      items={[
                        [
                          t("Bahasa", "Language"),
                          <select
                            aria-label="Language"
                            value={english ? "en" : "id"}
                            onChange={(e) => {
                              localStorage.lang = e.target.value;
                              location.reload();
                            }}
                          >
                            <option value="id">Bahasa Indonesia</option>
                            <option value="en">English</option>
                          </select>,
                        ],
                        [t("Tema", "Theme"), <ThemeSelect />],
                      ]}
                    />
                    <Details
                      title="Core"
                      items={[
                        [t("Alamat", "Address"), location.origin],
                        ...(info.project
                          ? [[t("Proyek", "Project"), info.project]]
                          : []),
                        ["Database", info.name],
                        ["PostgreSQL", info.postgres],
                        ["Core", h.version],
                      ]}
                    />
                  </>
                )}
                {page === "developer" && <Developer tables={info.tables} />}
                {page === "docs" && (
                  <section className="card details">
                    <h2>REST API</h2>
                    <p>
                      {t(
                        "Gunakan kunci aplikasi atau JWT sesuai izin tabel. PATCH dan DELETE memerlukan semua kolom primary key.",
                        "Use an app key or JWT according to table grants. PATCH and DELETE require every primary key field.",
                      )}
                    </p>
                    {info.tables.map((v) => (
                      <div key={v.name}>
                        <a href={"#tables/" + v.name}>
                          <Terminal />
                          {v.name}
                        </a>
                        <pre>
                          {'curl "' +
                            location.origin +
                            "/rest/v1/" +
                            v.name +
                            '?limit=20" -H "Authorization: Bearer $' +
                            (v.app ? "SLB_API_KEY" : "ACCESS_TOKEN") +
                            '"'}
                        </pre>
                      </div>
                    ))}
                    <a href="#auth">
                      Auth API <ArrowRight />
                    </a>
                  </section>
                )}
              </>
            )}
          </article>
          <MobileNav {...{ pages, page, open }} />
        </main>
      </div>
      {find !== null && (
        <Finder
          title={searchText}
          pages={pages}
          tables={info?.tables || []}
          close={() => search(null)}
        />
      )}
    </>
  );
}
createRoot(document.getElementById("root")).render(
  <ThemeProvider>
    {location.pathname === "/setup" ? (
      <React.Suspense
        fallback={<p role="status">{t("Memuat…", "Loading…")}</p>}
      >
        <Setup />
      </React.Suspense>
    ) : (
      <QueryClientProvider client={client}>
        <Login client={client}>
          <App />
        </Login>
      </QueryClientProvider>
    )}
  </ThemeProvider>,
);
