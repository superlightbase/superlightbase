import React, { useState } from "react";
import { Copy, Check, Link2 } from "lucide-react";
import { t } from "./common";

export default function OAuthProviders({
  providers,
  api,
  perform,
  busy,
  update,
}) {
  const [copied, copy] = useState("");
  const [status, notify] = useState("");
  function toggle(row) {
    if (
      row.enabled &&
      row.count &&
      !window.confirm(
        t(
          "Pengguna yang hanya mengandalkan provider ini tidak bisa login lagi sampai provider diaktifkan kembali. Nonaktifkan?",
          "Users who rely on this provider alone cannot sign in until it is enabled again. Disable it?",
        ),
      )
    )
      return;
    perform(async (valid) => {
      await api("oauth/" + row.name, "PUT", { enabled: !row.enabled });
      const { data } = await api("oauth");
      if (valid()) {
        update(data);
        notify(t("Pengaturan OAuth tersimpan.", "OAuth settings saved."));
      }
    });
  }
  return (
    <div className="oauthSettings">
      <p>
        {t(
          "Mengaktifkan provider membuka pendaftaran akun baru dengan email terverifikasi. Akun lama harus ditautkan setelah login.",
          "Enabling a provider allows new accounts with verified email addresses. Existing users must sign in before linking.",
        )}
      </p>
      <div className="oauthGrid">
        {providers.map((row) => {
          const title = row.name === "google" ? "Google" : "GitHub";
          const prefix = "SLB_" + row.name.toUpperCase();
          return (
            <section key={row.name}>
              <header>
                <h3>
                  <Link2 />
                  {title}
                </h3>
                <span
                  className={row.enabled && row.configured ? "good" : "neutral"}
                >
                  {!row.configured
                    ? t("Belum dikonfigurasi", "Not configured")
                    : row.enabled
                      ? t("Aktif", "Enabled")
                      : t("Nonaktif", "Disabled")}
                </span>
              </header>
              <p>
                {row.count} {t("akun tertaut", "linked accounts")}
              </p>
              <label>
                Callback URL
                <div className="oauthAddress">
                  <code>
                    {row.callback ||
                      t("Atur SLB_OAUTH_ORIGIN", "Set SLB_OAUTH_ORIGIN")}
                  </code>
                  <button
                    disabled={!row.callback}
                    aria-label={t("Salin callback ", "Copy callback ") + title}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(row.callback);
                        copy(row.name);
                        notify(t("URL tersalin.", "URL copied."));
                      } catch {
                        notify(
                          t(
                            "Salin URL secara manual.",
                            "Copy the URL manually.",
                          ),
                        );
                      }
                    }}
                  >
                    {copied === row.name ? <Check /> : <Copy />}
                  </button>
                </div>
              </label>
              {!row.configured && (
                <p>
                  {t("Siapkan di server", "Configure on server")}
                  <br />
                  <code>{prefix}_CLIENT_ID</code>
                  <br />
                  <code>{prefix}_CLIENT_SECRET</code>
                </p>
              )}
              <button
                className={row.enabled ? "outline" : "primary"}
                disabled={busy || (!row.configured && !row.enabled)}
                onClick={() => toggle(row)}
              >
                {row.enabled
                  ? t("Nonaktifkan ", "Disable ")
                  : t("Aktifkan ", "Enable ")}
                {title}
              </button>
            </section>
          );
        })}
      </div>
      <p role="status">{status}</p>
    </div>
  );
}
