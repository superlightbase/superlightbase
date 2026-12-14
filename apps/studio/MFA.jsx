import React, { useState, useEffect, useRef } from "react";
import { Smartphone, ShieldCheck, Copy } from "lucide-react";
import { Dialog, t } from "./common";
import {
  createClient,
  MFARequiredError,
} from "../../packages/sdk/src/index.ts";
import "./mfa.css";

const client = createClient(location.origin);
function Setup({ dismiss }) {
  const [step, show] = useState("login");
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
  const [setup, set] = useState(null);
  const [codes, save] = useState([]);
  const [copied, copy] = useState(false);
  const challenge = useRef(null);
  const user = useRef(null);
  const alive = useRef(true);
  const abort = useRef(new AbortController());
  useEffect(() => {
    const timer = setTimeout(dismiss, 300000);
    return () => {
      alive.current = false;
      abort.current.abort();
      clearTimeout(timer);
      user.current?.auth.logout().catch(() => {});
    };
  }, []);
  async function run(task) {
    wait(true);
    report("");
    try {
      await task();
    } catch (e) {
      if (e instanceof MFARequiredError) {
        challenge.current = e;
        show("verify");
      } else report(e.message);
    } finally {
      wait(false);
    }
  }
  async function signedIn(session) {
    const account = client.asUser(session.access_token);
    if (!alive.current) {
      await account.auth.logout();
      return;
    }
    user.current = account;
    const status = await account.auth.mfa.status();
    if (status.enabled) {
      show("active");
      return;
    }
    set(await account.auth.mfa.enroll());
    show("confirm");
  }
  function submit(event) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    event.currentTarget.reset();
    run(async () => {
      if (step === "login") return signedIn(await client.auth.login(input));
      if (step === "verify")
        return signedIn(await challenge.current.verify(input.code));
      const mfa = user.current.auth.mfa;
      if (step === "disable") {
        await mfa.disable(input.code);
        user.current = null;
        show("disabled");
        return;
      }
      const result =
        step === "confirm"
          ? await mfa.confirm(input.code)
          : await mfa.regenerate(input.code);
      set(null);
      save(result.recovery_codes);
      show("codes");
    });
  }
  function close() {
    if (!busy || step === "login") dismiss();
  }
  return (
    <Dialog close={close} title={t("MFA akun saya", "My account MFA")}>
      <div className="mfaSetup">
        {step === "login" && (
          <>
            <p>
              {t(
                "Masuk dengan akun aplikasi Anda. Sesi ini ditutup setelah pengaturan selesai atau setelah lima menit.",
                "Sign in with your app account. This session ends on close or after five minutes.",
              )}
            </p>
            <form onSubmit={submit}>
              <label>
                Email
                <input
                  name="email"
                  type="email"
                  required
                  autoComplete="username"
                />
              </label>
              <label>
                {t("Kata sandi", "Password")}
                <input
                  name="password"
                  type="password"
                  required
                  autoComplete="current-password"
                />
              </label>
              <button disabled={busy} className="primary">
                {t("Masuk", "Sign in")}
              </button>
            </form>
            <div className="mfaActions">
              {["google", "github"].map((provider) => (
                <button
                  key={provider}
                  className="outline"
                  disabled={busy}
                  onClick={() =>
                    run(async () =>
                      signedIn(
                        await client.auth.signInWithOAuth(
                          provider,
                          abort.current.signal,
                        ),
                      ),
                    )
                  }
                >
                  {provider === "google" ? "Google" : "GitHub"}
                </button>
              ))}
            </div>
          </>
        )}
        {step === "confirm" && (
          <>
            <p>
              {t(
                "Pindai dengan Google Authenticator atau aplikasi TOTP lain. Setelah konfirmasi, sesi lain akan dicabut.",
                "Scan with Google Authenticator or another TOTP app. Confirmation revokes other sessions.",
              )}
            </p>
            <img
              src={setup.qr}
              alt={t("QR pendaftaran MFA", "MFA enrollment QR")}
            />
            <details>
              <summary>
                {t("Masukkan kunci secara manual", "Enter the key manually")}
              </summary>
              <code>{setup.secret}</code>
            </details>
          </>
        )}
        {step === "active" && (
          <>
            <p>
              {t(
                "MFA aktif. Gunakan kode baru untuk mengubah pengaturan.",
                "MFA is active. Use a fresh code to change settings.",
              )}
            </p>
            <button className="outline" onClick={() => show("recovery")}>
              {t("Ganti kode pemulihan", "Replace recovery codes")}
            </button>
            <button className="outline" onClick={() => show("disable")}>
              {t("Nonaktifkan MFA", "Disable MFA")}
            </button>
          </>
        )}
        {step === "disable" && (
          <p>
            {t(
              "Menonaktifkan MFA mencabut semua sesi dan kode pemulihan.",
              "Disabling MFA revokes all sessions and recovery codes.",
            )}
          </p>
        )}
        {step === "recovery" && (
          <p>
            {t(
              "Kode pemulihan lama akan dibatalkan.",
              "All previous recovery codes will be invalidated.",
            )}
          </p>
        )}
        {["verify", "confirm", "recovery", "disable"].includes(step) && (
          <form key={step} onSubmit={submit}>
            <label>
              {step === "confirm"
                ? t("Kode enam digit", "Six-digit code")
                : t(
                    "Kode baru dari aplikasi atau kode pemulihan",
                    "New authenticator code or recovery code",
                  )}
              <input
                type="text"
                inputMode={step === "confirm" ? "numeric" : "text"}
                pattern={step === "confirm" ? "[0-9]{6}" : undefined}
                name="code"
                required
                autoComplete="one-time-code"
                maxLength={26}
              />
            </label>
            <button
              className={step === "disable" ? "danger" : "primary"}
              disabled={busy}
            >
              {step === "disable"
                ? t("Ya, nonaktifkan MFA", "Confirm disable")
                : t("Konfirmasi", "Confirm")}
            </button>
          </form>
        )}
        {step === "codes" && (
          <>
            <h3>
              {t("Simpan 8 kode pemulihan", "Save your 8 recovery codes")}
            </h3>
            <p>
              {t(
                "Setiap kode hanya berlaku sekali. Simpan di tempat aman sebelum menutup jendela ini.",
                "Each code works once. Store these securely before closing.",
              )}
            </p>
            <pre>{codes.join("\n")}</pre>
            <button
              className="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(codes.join("\n"));
                  copy(true);
                } catch {
                  report(t("Salin secara manual.", "Copy manually."));
                }
              }}
            >
              <Copy />
              {copied ? t("Tersalin", "Copied") : t("Salin kode", "Copy codes")}
            </button>
            <button className="primary" onClick={close}>
              {t("Selesai", "Done")}
            </button>
          </>
        )}
        {step === "disabled" && (
          <p>
            {t(
              "MFA dinonaktifkan. Masuk kembali untuk melanjutkan.",
              "MFA disabled. Sign in again to continue.",
            )}
          </p>
        )}
        {busy && <p role="status">{t("Memproses…", "Working…")}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}

export default function MFA() {
  const [open, set] = useState(false);
  return (
    <section className="card mfaBanner">
      <div>
        <h2>
          <ShieldCheck />
          {t("Autentikasi dua faktor", "Two-factor authentication")}
        </h2>
        <p>
          {t(
            "Lindungi akun aplikasi dengan kode dari ponsel Anda.",
            "Protect your app account with a code from your phone.",
          )}
        </p>
      </div>
      <button className="outline" onClick={() => set(true)}>
        <Smartphone />
        {t("Kelola MFA saya", "Manage my MFA")}
      </button>
      {open && <Setup dismiss={() => set(false)} />}
    </section>
  );
}
