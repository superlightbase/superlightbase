import OAuthProviders from "./OAuthProviders";
import React, { useState } from "react";
import {
  Link2,
  Clock3,
  Mail,
  History,
  Save,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import { t, english } from "./common";
import "./authSettings.css";

export default function AuthSettings({ api, perform, busy }) {
  const [tab, select] = useState("");
  const [data, set] = useState(null);
  const [saved, mark] = useState(false);
  const cfg = data?.settings;
  function load(next) {
    perform(async (valid) => {
      const { data } = await api(next === "oauth" ? "oauth" : "auth-settings");
      if (valid()) {
        set(data);
        select(next);
        mark(false);
      }
    });
  }
  function edit(key, value) {
    set({ ...data, settings: { ...cfg, [key]: value } });
    mark(false);
  }
  function save(e) {
    e.preventDefault();
    perform(async (valid) => {
      await api("auth-settings", "PUT", {
        ...cfg,
        days: Number(cfg.days),
        minutes: Number(cfg.minutes),
      });
      if (valid()) mark(true);
    });
  }
  const templates = [
    ["verification", t("Verifikasi email", "Verify email")],
    ["recovery", t("Reset kata sandi", "Password reset")],
  ];
  return (
    <section className="card authPolicy">
      <header>
        <h2>
          <SlidersHorizontal />
          {t("Pengaturan autentikasi", "Authentication settings")}
        </h2>
        {tab && (
          <button
            className="outline"
            disabled={busy}
            onClick={() => select("")}
          >
            {t("Tutup", "Close")}
          </button>
        )}
      </header>
      <div className="policyTabs">
        {[
          ["session", Clock3, t("Masa sesi", "Session lifetime")],
          ["email", Mail, "Email & SMTP"],
          ["oauth", Link2, "OAuth"],
          ["history", History, t("Riwayat login", "Login history")],
        ].map(([id, Icon, label]) => (
          <button
            className="outline"
            key={id}
            disabled={busy}
            aria-pressed={tab === id}
            onClick={() => load(id)}
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>
      {tab === "oauth" ? (
        <OAuthProviders
          providers={data}
          update={set}
          {...{ api, perform, busy }}
        />
      ) : tab === "history" ? (
        <>
          <header>
            <p>
              {t(
                "20 percobaan login terakhir untuk akun terdaftar.",
                "Last 20 sign-in attempts for registered accounts.",
              )}
            </p>
            <button disabled={busy} onClick={() => load(tab)}>
              <RefreshCw />
              {t("Segarkan", "Refresh")}
            </button>
          </header>
          {!data.events.length && (
            <p>{t("Belum ada aktivitas login.", "No login activity yet.")}</p>
          )}
          {data.events.map((item, i) => (
            <div className="policyEntry" key={i}>
              <strong>{item.email}</strong>
              <time>
                {new Date(item.created_at).toLocaleString(
                  english ? "en-GB" : "id-ID",
                )}
              </time>
              <span className={item.success ? "good" : "neutral"}>
                {item.success ? t("Berhasil", "Success") : t("Gagal", "Failed")}
              </span>
            </div>
          ))}
        </>
      ) : (
        tab && (
          <form onSubmit={save}>
            <fieldset disabled={busy}>
              {tab === "session" ? (
                <>
                  <label>
                    {t("Sesi baru (1–90 hari)", "New sessions (1–90 days)")}
                    <input
                      type="number"
                      min="1"
                      max="90"
                      required
                      value={cfg.days}
                      onChange={(e) => edit("days", e.target.value)}
                    />
                  </label>
                  <label>
                    {t(
                      "Token akses (5–60 menit)",
                      "Access token (5–60 minutes)",
                    )}
                    <input
                      type="number"
                      min="5"
                      max="60"
                      required
                      value={cfg.minutes}
                      onChange={(e) => edit("minutes", e.target.value)}
                    />
                  </label>
                  <p>
                    {t(
                      "Sesi aktif tetap memakai tanggal kedaluwarsa semula. Durasi JWT berlaku saat token berikutnya diterbitkan.",
                      "Existing sessions keep their expiry date. The JWT duration applies to newly issued tokens.",
                    )}
                  </p>
                </>
              ) : (
                <>
                  <label>
                    SMTP
                    <select
                      value={cfg.relay}
                      onChange={(e) => edit("relay", e.target.value)}
                    >
                      <option value="">{t("Nonaktif", "Disabled")}</option>
                      {data.available && (
                        <option value={data.available}>{data.available}</option>
                      )}
                      {cfg.relay && cfg.relay !== data.available && (
                        <option disabled value={cfg.relay}>
                          {t("Tidak tersedia", "Unavailable")}
                        </option>
                      )}
                    </select>
                  </label>
                  <label>
                    {t("Email pengirim", "Sender email")}
                    <input
                      type="email"
                      required={!!cfg.relay}
                      placeholder="auth@example.com"
                      value={cfg.sender}
                      onChange={(e) => edit("sender", e.target.value)}
                    />
                  </label>
                  <p>
                    {t(
                      "Atur SLB_SMTP_RELAY (host dan port), SLB_SMTP_USER dan SLB_SMTP_PASSWORD di server. TLS wajib. Gunakan satu {{code}} per templat. Kode berlaku 15 menit.",
                      "Set SLB_SMTP_RELAY (host and port), SLB_SMTP_USER and SLB_SMTP_PASSWORD on the server. TLS is required. Include one {{code}} per template. Codes expire in 15 minutes.",
                    )}
                  </p>
                  {templates.map(([key, label]) => (
                    <label key={key}>
                      {label}
                      <textarea
                        rows="4"
                        required
                        maxLength="2048"
                        value={cfg[key]}
                        onChange={(e) => {
                          e.target.setCustomValidity(
                            e.target.value.split("{{code}}").length === 2
                              ? ""
                              : t(
                                  "Sertakan satu {{code}}.",
                                  "Include one {{code}}.",
                                ),
                          );
                          edit(key, e.target.value);
                        }}
                      />
                    </label>
                  ))}
                </>
              )}
            </fieldset>
            <footer>
              <button type="submit" className="primary" disabled={busy}>
                <Save />
                {t("Simpan pengaturan", "Save settings")}
              </button>
              {saved && <span role="status">{t("Tersimpan", "Saved")}</span>}
            </footer>
          </form>
        )
      )}
    </section>
  );
}
