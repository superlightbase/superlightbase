import { ThemeButton, useTheme } from "./Theme";
import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Database,
  Languages,
  ShieldCheck,
  Server,
  FolderOpen,
} from "lucide-react";
import BrandMark from "./BrandMark";
import { english, t } from "./common";
import "./setup.css";

const messages = {
  link: t(
    "Buka kembali tautan privat dari terminal. Jika sudah kedaluwarsa, jalankan slb setup lagi.",
    "Reopen the private link from your terminal. If expired, run slb setup again.",
  ),
  busy: t(
    "Permintaan sedang diproses. Tunggu sebentar lalu coba lagi.",
    "Please wait a moment and retry.",
  ),
  config: t(
    "Konfigurasi sudah ada. Gunakan folder proyek baru.",
    "Configuration already exists. Choose a new project directory.",
  ),
  invalid: t(
    "Periksa nama proyek, nama database, pengguna, dan port.",
    "Check the project, database name, user and port.",
  ),
  owner: t(
    "Periksa email dan gunakan kata sandi minimal 12 karakter.",
    "Check your email and use a password of at least 12 characters.",
  ),
  connect: t(
    "Tidak dapat terhubung. Periksa port, pengguna, kata sandi dan akses ke database postgres.",
    "Connection failed. Check your port, user, password and access to the postgres database.",
  ),
  exists: t(
    "Nama database sudah digunakan. Pilih nama lain.",
    "Database already exists. Choose another name.",
  ),
  permission: t(
    "Pengguna PostgreSQL ini tidak memiliki izin CREATEDB.",
    "This PostgreSQL user needs CREATEDB permission.",
  ),
  create: t(
    "Database tidak dapat dibuat. Periksa nama dan izin PostgreSQL.",
    "Could not create the database. Check its name and permissions.",
  ),
  directory: t(
    "Folder konfigurasi tidak dapat ditulis. Periksa lokasi dan izin folder.",
    "Cannot write the configuration. Check the folder and its permissions.",
  ),
  save: t(
    "Database sudah dibuat, tetapi konfigurasi gagal disimpan. Periksa folder proyek sebelum mencoba lagi.",
    "Database created, but configuration could not be saved. Inspect the project folder before retrying.",
  ),
  initialize: t(
    "Konfigurasi tersimpan. Periksa PostgreSQL, jalankan slb start dan buat Owner lewat slb studio-admin.",
    "Configuration saved. Check PostgreSQL, run slb start and create the Owner using slb studio-admin.",
  ),
  offline: t(
    "Koneksi ke Studio terputus. Periksa terminal dan status proyek.",
    "Lost connection to Studio. Check the terminal and project status.",
  ),
};
const steps = [
  [
    t("Proyek", "Project"),
    t("Buat proyek baru", "Create a project"),
    t(
      "Beri nama proyek dan database PostgreSQL yang akan dibuat di komputer ini.",
      "Name your project and the PostgreSQL database to create on this computer.",
    ),
  ],
  [
    "PostgreSQL",
    t("Hubungkan PostgreSQL", "Connect PostgreSQL"),
    t(
      "Gunakan server lokal yang sudah berjalan. Pemeriksaan belum membuat database.",
      "Use a running local server. This check does not create a database.",
    ),
  ],
  [
    "Owner",
    t("Buat akun Owner", "Create the Owner account"),
    t(
      "Akun ini mengelola proyek dan anggota tim di Studio.",
      "Use this account to manage the project and your Studio team.",
    ),
  ],
  [
    t("Tinjau", "Review"),
    t("Tinjau pengaturan", "Review settings"),
    t(
      "Pastikan detail berikut benar sebelum membuat proyek.",
      "Confirm these details before creating your project.",
    ),
  ],
];
const blank = {
  project: "",
  database: "",
  user: "",
  port: 5432,
  connections: 10,
  password: "",
  email: "",
  ownerPassword: "",
  repeat: "",
};

export default function Setup() {
  const { dark } = useTheme();
  const key = useRef(location.hash.slice(1));
  const [step, move] = useState(0),
    [v, set] = useState(blank),
    [error, fail] = useState(key.current ? "" : "link"),
    [busy, wait] = useState(false),
    [version, connected] = useState(""),
    [ready, mark] = useState(false);
  const [manual, custom] = useState(false);
  const title = useRef();
  useEffect(() => {
    document.documentElement.lang = english ? "en" : "id";
    history.replaceState(null, "", location.pathname);
    document.title =
      t("Siapkan proyek", "Project setup") + " · Superlightbase Studio";
  }, []);
  useEffect(() => {
    title.current?.focus();
    window.scrollTo(0, 0);
  }, [step]);
  useEffect(() => {
    if (step !== 4) return;
    let stopped = false,
      timeout;
    async function check() {
      try {
        const res = await fetch("/health", { cache: "no-store" });
        if (res.ok && (await res.json()).status === "ok") {
          if (!stopped) mark(true);
          return;
        }
      } catch {}
      if (!stopped) timeout = setTimeout(check, 800);
    }
    check();
    return () => {
      stopped = true;
      clearTimeout(timeout);
    };
  }, [step]);
  function update(name, value) {
    const changes = { [name]: value };
    if (name === "database") custom(true);
    if (name === "project" && !manual) {
      const slug = value
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      changes.database = (/^\d/.test(slug) ? "slb_" : "") + slug.slice(0, 58);
    }
    set({ ...v, ...changes });
    fail("");
  }
  function field(name, label, options = {}, hint) {
    return (
      <label>
        {label}
        <input
          name={name}
          autoComplete="off"
          required
          value={v[name]}
          onChange={(e) => update(name, e.target.value)}
          {...options}
        />
        {hint && <small>{hint}</small>}
      </label>
    );
  }
  function go(n) {
    move(n);
    fail("");
  }
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    if (step === 0) {
      if (!v.project.trim()) return fail("invalid");
      go(1);
      return;
    }
    if (step === 2) {
      if ([...v.ownerPassword].length < 12) return fail("owner");
      if (v.ownerPassword !== v.repeat) return fail("match");
      go(3);
      return;
    }
    const {
      project,
      database,
      user,
      password,
      port,
      connections,
      email,
      ownerPassword,
    } = v;
    const body = {
      project,
      database,
      user,
      password,
      port: Number(port),
      connections: Number(connections),
    };
    if (step === 3) Object.assign(body, { email, ownerPassword });
    wait(true);
    fail("");
    try {
      const res = await fetch(step === 1 ? "/setup/check" : "/setup/finish", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        credentials: "omit",
        headers: {
          "Content-Type": "application/json",
          "X-SLB-Setup": key.current,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        fail(data.error || "offline");
        return;
      }
      if (step === 1) {
        connected(data.version);
        go(2);
      } else {
        key.current = "";
        set({ ...blank, project });
        go(4);
      }
    } catch {
      fail("offline");
    } finally {
      wait(false);
    }
  }
  const blocked = ["link", "config", "save", "initialize"].includes(error);
  const next =
    step === 1
      ? t("Uji koneksi", "Test connection")
      : step === 3
        ? t("Buat proyek", "Create project")
        : t("Lanjut", "Continue");
  return (
    <div className="setup">
      <div className="setup-top">
        <div>
          <BrandMark size={32} light={dark} />
          Superlightbase <span>Studio</span>
        </div>
        <ThemeButton />
        {step === 0 && key.current && (
          <button
            type="button"
            onClick={() => {
              localStorage.lang = english ? "id" : "en";
              history.replaceState(null, "", "/setup#" + key.current);
              location.reload();
            }}
          >
            <Languages />
            {english ? "ID" : "EN"}
          </button>
        )}
      </div>
      <div className="setup-sheet">
        <div className="setup-rail">
          <div className="setup-caption">
            <Server />
            {t("Penyiapan lokal", "Local setup")}
          </div>
          <ol>
            {steps.map(([name], i) => (
              <li
                key={name}
                aria-current={step === i ? "step" : undefined}
                className={step > i ? "complete" : ""}
              >
                <span>{step > i ? <Check /> : i + 1}</span>
                {name}
              </li>
            ))}
          </ol>
          <div className="setup-host">
            <Database />
            127.0.0.1
          </div>
        </div>
        {step === 4 ? (
          <div className="setup-body setup-done">
            <CheckCircle2 />
            <h1 ref={title} tabIndex={-1}>
              {t("Proyek berhasil dibuat", "Project created")}
            </h1>
            <p>
              {v.project} ·{" "}
              {t(
                "Masuk dengan email dan kata sandi Owner.",
                "Sign in with the Owner email and password.",
              )}
            </p>
            {ready ? (
              <a href="/" className="primary">
                {t("Buka Studio", "Open Studio")}
                <ArrowRight />
              </a>
            ) : (
              <p role="status">
                {t(
                  "Menunggu Core. Periksa terminal jika proses berhenti.",
                  "Waiting for Core. Check the terminal if startup stops.",
                )}
              </p>
            )}
          </div>
        ) : (
          <form className="setup-body" onSubmit={submit} key={step}>
            <div className="setup-kicker">
              {t("Langkah", "Step")} {step + 1} / 4
            </div>
            <h1 tabIndex={-1} ref={title}>
              {steps[step][1]}
            </h1>
            <p>{steps[step][2]}</p>
            <fieldset disabled={busy || blocked}>
              {step === 0 && (
                <>
                  {field("project", t("Nama proyek", "Project name"), {
                    maxLength: 64,
                    placeholder: t("Toko Nusantara", "Northwind Store"),
                  })}
                  {field(
                    "database",
                    t("Database baru", "New database"),
                    {
                      maxLength: 63,
                      pattern: "[a-z][a-z0-9_]{0,62}",
                      placeholder: "toko_nusantara",
                    },
                    t(
                      "Mulai dengan huruf kecil. Gunakan a–z, angka, atau garis bawah.",
                      "Start with a lowercase letter. Use a–z, digits or underscores.",
                    ),
                  )}
                  <div className="setup-note">
                    <FolderOpen />
                    {t(
                      "Konfigurasi disimpan di folder tempat Anda menjalankan perintah setup.",
                      "Configuration is saved in the directory where you ran setup.",
                    )}
                  </div>
                </>
              )}
              {step === 1 && (
                <>
                  <div className="setup-pair">
                    {field("port", "Port", {
                      type: "number",
                      min: 1,
                      max: 65535,
                    })}
                    {field(
                      "connections",
                      t("Batas koneksi", "Connection limit"),
                      { type: "number", min: 1, max: 100 },
                    )}
                  </div>
                  {field(
                    "user",
                    t("Pengguna PostgreSQL", "PostgreSQL user"),
                    {
                      maxLength: 63,
                      autoComplete: "username",
                      placeholder: "postgres",
                    },
                    t(
                      "Memerlukan izin CREATEDB.",
                      "Requires CREATEDB permission.",
                    ),
                  )}
                  {field(
                    "password",
                    t(
                      "Kata sandi PostgreSQL (opsional)",
                      "PostgreSQL password (optional)",
                    ),
                    {
                      type: "password",
                      required: false,
                      autoComplete: "current-password",
                      maxLength: 1024,
                    },
                    t(
                      "Jika diisi, kata sandi disimpan di berkas konfigurasi privat.",
                      "If provided, this password is saved in the private configuration file.",
                    ),
                  )}
                </>
              )}
              {step === 2 && (
                <>
                  <div className="setup-success">
                    <CheckCircle2 />
                    PostgreSQL {version} · {t("Terhubung", "Connected")}
                  </div>
                  {field("email", "Email Owner", {
                    type: "email",
                    autoComplete: "username",
                    maxLength: 254,
                    placeholder: "owner@example.com",
                  })}
                  {field(
                    "ownerPassword",
                    t("Kata sandi Owner", "Owner password"),
                    {
                      type: "password",
                      autoComplete: "new-password",
                      minLength: 12,
                      maxLength: 1024,
                    },
                    t("Minimal 12 karakter.", "At least 12 characters."),
                  )}
                  {field("repeat", t("Ulangi kata sandi", "Confirm password"), {
                    type: "password",
                    autoComplete: "new-password",
                    minLength: 12,
                    maxLength: 1024,
                  })}
                </>
              )}
              {step === 3 && (
                <>
                  <dl>
                    {[
                      [t("Proyek", "Project"), v.project],
                      ["Database", v.database],
                      ["PostgreSQL " + version, "127.0.0.1:" + v.port],
                      [t("Pengguna", "User"), v.user],
                      [t("Batas koneksi", "Connections"), v.connections],
                      ["Owner", v.email],
                    ].map(([k, val]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{val}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="setup-note">
                    <ShieldCheck />
                    {t(
                      "Studio akan membuat database, menerapkan migrasi Core, dan menyimpan akun Owner.",
                      "Studio will create the database, apply Core migrations and save the Owner account.",
                    )}
                  </div>
                </>
              )}
            </fieldset>
            {error && (
              <p role="alert">
                {error === "match"
                  ? t("Kata sandi tidak cocok.", "Passwords do not match.")
                  : messages[error] || messages.offline}
              </p>
            )}
            {!blocked && (
              <div className="setup-actions">
                {step > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => go(step - 1)}
                  >
                    <ArrowLeft />
                    {t("Kembali", "Back")}
                  </button>
                )}
                <button className="primary" disabled={busy}>
                  {busy ? t("Memproses…", "Working…") : next}
                  <ArrowRight />
                </button>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
