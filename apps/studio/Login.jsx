import { ThemeButton, useTheme } from "./Theme";
import BrandMark, { FoldedS } from "./BrandMark";
import React, { useEffect, useState, useRef } from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  LogOut,
  Languages,
  LoaderCircle,
  Mail,
  LockKeyhole,
} from "lucide-react";
import { english, t } from "./common";
import "./login.css";

function session(method = "GET", body) {
  return fetch(
    method === "DELETE" ? "/studio/admin/token" : "/studio/session",
    {
      method,
      cache: "no-store",
      redirect: "error",
      credentials: "same-origin",
      headers: { "X-SLB-Studio": "1", "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    },
  );
}
const unavailable = t(
  "Studio tidak dapat dihubungi. Coba lagi.",
  "Cannot reach Studio. Try again.",
);
const expired = t(
  "Sesi berakhir. Silakan masuk kembali.",
  "Session expired. Sign in again.",
);
export function SignOut() {
  const [busy, setBusy] = useState(false);
  const label = t("Keluar", "Sign out");
  async function logout() {
    setBusy(true);
    try {
      const res = await session("DELETE");
      if (!res.ok && res.status !== 401) throw Error();
      window.dispatchEvent(new Event("studio-logout"));
      localStorage.setItem("studioLogout", String(Date.now()));
    } catch {
      setBusy(false);
      window.alert(
        t(
          "Gagal keluar. Periksa koneksi dan coba lagi.",
          "Sign out failed. Check your connection and try again.",
        ),
      );
    }
  }
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={busy}
      onClick={logout}
    >
      <LogOut />
    </button>
  );
}

function Stack() {
  return (
    <svg
      className="signin-stack"
      viewBox="0 0 560 420"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="face" x2="1" y2="1">
          <stop stopColor="#84deff" />
          <stop offset=".55" stopColor="#4086ff" />
          <stop offset="1" stopColor="#203dc4" />
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="#3266f5" />
          <stop offset=".48" stopColor="#183ba9" />
          <stop offset=".52" stopColor="#10297b" />
          <stop offset="1" stopColor="#2862ed" />
        </linearGradient>
        <g id="tile" stroke="#a0dfff" strokeWidth="1.3">
          <path
            fill="url(#edge)"
            d="M136 158v26q0 7 11 13l116 61q17 9 34 0l116-61q11-6 11-13v-26Z"
          />
          <path
            fill="url(#face)"
            d="M147 145l116-61q17-9 34 0l116 61q22 12 0 24l-116 61q-17 9-34 0l-116-61q-22-12 0-24Z"
          />
          <path
            d="M163 190l29 15"
            stroke="#9efbff"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
      </defs>
      <g stroke="#699cff" strokeWidth="1.4">
        <path
          d="M0 195l96 50 50-26M560 190l-96 50-58-30M52 370l132-70v-42M508 370l-132-70v-42M280 28v60M43 116l92 48M517 116l-92 48"
          strokeDasharray="5 5"
        />
        {[
          [96, 245],
          [464, 240],
          [52, 370],
          [508, 370],
          [280, 28],
          [43, 116],
          [517, 116],
        ].map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="5" fill="#94efff" />
        ))}
      </g>
      <use href="#tile" y="108" />
      <use href="#tile" y="54" />
      <use href="#tile" />
      <g transform="matrix(1.4 .74 -1.4 .74 280 110)">
        <FoldedS light />
      </g>
    </svg>
  );
}

export default function Login({ children, client }) {
  const { dark } = useTheme();
  const [state, setState] = useState("check"),
    [error, setError] = useState(""),
    [visible, show] = useState(false);
  const [challenge, ask] = useState(false);
  const timer = useRef(),
    generation = useRef(0);
  function lock(message = "") {
    document.title = "Superlightbase Studio";
    generation.current++;
    clearTimeout(timer.current);
    client.clear();
    setState("login");
    show(false);
    setError(message);
  }
  async function verify(data) {
    const id = ++generation.current;
    setError("");
    setState(data ? "busy" : "check");
    try {
      const res = await session(data ? "POST" : "GET", data);
      if (id !== generation.current) return;
      if (res.status === 202 && data) {
        ask(true);
        show(false);
        setState("login");
        return;
      }
      if (res.status === 401 && data?.code)
        return lock(
          t(
            "Periksa kata sandi dan gunakan kode baru.",
            "Check your password and use a fresh code.",
          ),
        );
      if (res.status === 401)
        return lock(
          data
            ? t("Email atau kata sandi salah.", "Incorrect email or password.")
            : "",
        );
      if (res.status === 429)
        return lock(
          t(
            "Terlalu banyak percobaan. Tunggu sebentar.",
            "Too many attempts. Wait a moment.",
          ),
        );
      const ttl = Number(res.headers.get("X-Admin-TTL"));
      if (!res.ok || !(ttl > 0)) throw Error();
      clearTimeout(timer.current);
      timer.current = setTimeout(() => lock(expired), ttl * 1000);
      ask(false);
      setState("open");
    } catch {
      if (id === generation.current) lock(unavailable);
    }
  }
  useEffect(() => {
    document.documentElement.lang = english ? "en" : "id";
    verify();
    const expire = () => lock(expired),
      logout = () => lock(),
      storage = (e) => {
        if (e.key === "studioLogout") logout();
      };
    window.addEventListener("studio-expired", expire);
    window.addEventListener("studio-logout", logout);
    window.addEventListener("storage", storage);
    return () => {
      generation.current++;
      clearTimeout(timer.current);
      window.removeEventListener("studio-expired", expire);
      window.removeEventListener("studio-logout", logout);
      window.removeEventListener("storage", storage);
    };
  }, []);
  if (state === "open") return children;
  const busy = state === "busy";
  return (
    <div className="signin">
      <div className="signin-art">
        <Stack />
        <div className="signin-caption">
          <strong>
            {t("Satu ruang untuk backend Anda.", "One space for your backend.")}
          </strong>
          <p>
            {t(
              "Kelola database, akses pengguna, dan penyimpanan.",
              "Manage your database, users and storage.",
            )}
          </p>
        </div>
      </div>
      <div className="signin-panel">
        <div className="signin-nav">
          <div>
            <BrandMark size={32} light={dark} />
            Superlightbase <span>Studio</span>
          </div>
          <ThemeButton />
          <button
            type="button"
            aria-label={t("Switch to English", "Gunakan bahasa Indonesia")}
            onClick={() => {
              localStorage.lang = english ? "id" : "en";
              location.reload();
            }}
          >
            <Languages />
            {english ? "ID" : "EN"}
          </button>
        </div>
        {state === "check" ? (
          <p role="status">{t("Memeriksa sesi…", "Checking session…")}</p>
        ) : (
          <form
            className="signin-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy) return;
              const f = e.currentTarget.elements;
              verify({
                email: f.email.value.trim(),
                password: f.password.value,
                code: f.code?.value.trim() || "",
              });
              if (f.code) f.code.value = "";
            }}
          >
            <h1>{t("Masuk ke Studio", "Sign in to Studio")}</h1>
            <p>
              {t(
                "Gunakan akun administrator Superlightbase.",
                "Use your Superlightbase administrator account.",
              )}
            </p>
            <fieldset disabled={busy} className="login-credentials">
              <label htmlFor="studio-email">
                {t("Email admin", "Admin email")}
              </label>
              <div className="signin-input">
                <Mail />
                <input
                  id="studio-email"
                  type="email"
                  name="email"
                  autoComplete="username"
                  required
                  maxLength={254}
                  placeholder="admin@example.com"
                />
              </div>
              <label htmlFor="studio-password">
                {t("Kata sandi", "Password")}
              </label>
              <div className="signin-input">
                <LockKeyhole />
                <input
                  id="studio-password"
                  name="password"
                  required
                  type={visible ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder={t("Masukkan kata sandi", "Enter password")}
                />
                <button
                  type="button"
                  onClick={() => show(!visible)}
                  aria-label={
                    visible
                      ? t("Sembunyikan kata sandi", "Hide password")
                      : t("Tampilkan kata sandi", "Show password")
                  }
                >
                  {visible ? <EyeOff /> : <Eye />}
                </button>
              </div>
            </fieldset>
            {challenge && (
              <>
                <label htmlFor="studio-code">
                  {t(
                    "Kode autentikator atau kode pemulihan",
                    "Authenticator or recovery code",
                  )}
                </label>
                <div className="signin-input">
                  <input
                    autoFocus
                    autoComplete="one-time-code"
                    id="studio-code"
                    name="code"
                    required
                    maxLength={64}
                  />
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.form.reset();
                    ask(false);
                    setError("");
                  }}
                >
                  {t("Gunakan akun lain", "Use another account")}
                </button>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <button className="signin-submit" disabled={busy}>
              {busy ? (
                <>
                  {t("Memeriksa…", "Signing in…")}
                  <LoaderCircle />
                </>
              ) : (
                <>
                  {t("Masuk", "Sign in")}
                  <ArrowRight />
                </>
              )}
            </button>
            <details>
              <summary>
                {t(
                  "Belum punya akun atau lupa kata sandi?",
                  "Need an account or forgot your password?",
                )}
              </summary>
              <p>
                {t(
                  "Di terminal server, jalankan perintah ini dengan email Anda. Untuk mengganti akun Owner, menonaktifkan 2FA Owner dan mencabut semua sesi Studio, tambahkan --reset.",
                  "On the server, run this command with your email. Append --reset to reset the Owner account, disable Owner 2FA and revoke all Studio sessions.",
                )}
              </p>
              <code>slb studio-admin admin@example.com</code>
              <code>
                docker compose exec core slb studio-admin admin@example.com
              </code>
            </details>
          </form>
        )}
        <div className="signin-foot">
          {t("Akses khusus administrator", "Administrator access only")}
        </div>
      </div>
    </div>
  );
}
