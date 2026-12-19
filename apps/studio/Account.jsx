import React, { useState } from "react";
import {
  Laptop,
  Smartphone,
  KeyRound,
  ShieldCheck,
  UserPlus,
  UsersRound,
  Monitor,
} from "lucide-react";
import { t, english, Dialog, request } from "./common";
import "./account.css";

const labels = {
  profile: t("Edit profil", "Edit profile"),
  password: t("Ubah kata sandi", "Change password"),
  revoke: t("Keluarkan perangkat", "Sign out device"),
  others: t("Keluar dari perangkat lain", "Sign out other devices"),
  enroll: t("Aktifkan 2FA", "Enable 2FA"),
  confirm: t("Verifikasi autentikator", "Verify authenticator"),
  codes: t("Buat ulang kode", "Regenerate codes"),
  disable: t("Nonaktifkan 2FA", "Disable 2FA"),
  create: t("Tambah admin", "Add administrator"),
  role: t("Ubah peran", "Change role"),
  remove: t("Hapus akses", "Remove access"),
  saved: t("Kode pemulihan", "Recovery codes"),
};
const roles = {
  admin: t(
    "Mengelola proyek dan pengguna aplikasi.",
    "Manage project and application users.",
  ),
  developer: t(
    "Baca skema dan log. Akses data memerlukan kredensial aplikasi.",
    "Read schema and logs. Data requires application credentials.",
  ),
  viewer: t("Lihat ringkasan dan metrik.", "View overview and metrics."),
};
export function Portrait({ me }) {
  return me.avatar ? (
    <img className="studio-photo" alt="" src={me.avatar} />
  ) : (
    <span>{(me.name || me.email).slice(0, 2).toUpperCase()}</span>
  );
}
function device(ua) {
  const mobile = /Android|iPhone|iPad/.test(ua);
  const browser = [
    ["Edg/", "Edge"],
    ["Firefox/", "Firefox"],
    ["Chrome/", "Chrome"],
    ["Safari/", "Safari"],
  ].find(([s]) => ua.includes(s));
  const system = ["Android", "iPhone", "iPad", "Windows", "Mac", "Linux"].find(
    (s) => ua.includes(s),
  );
  return (
    <>
      {mobile ? <Smartphone /> : <Laptop />}
      <div>
        <strong>
          {[browser?.[1], system].filter(Boolean).join(" · ") ||
            t("Perangkat lain", "Other device")}
        </strong>
      </div>
    </>
  );
}
async function photo(file) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 5 * 1024 * 1024
  )
    throw Error();
  const img = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 160;
  const side = Math.min(img.width, img.height);
  canvas
    .getContext("2d")
    .drawImage(
      img,
      (img.width - side) / 2,
      (img.height - side) / 2,
      side,
      side,
      0,
      0,
      160,
      160,
    );
  img.close();
  return canvas.toDataURL("image/jpeg", 0.88);
}

export default function Account({ me, refresh }) {
  const [modal, open] = useState(null),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [note, notify] = useState("");
  const action = modal?.action;
  const sessions = me.sessions || [];
  const team = me.members || [];
  const self = action === "profile";
  const create = action === "create";
  const password = create || action === "password";
  const proof = !["revoke", "others", "confirm", "saved"].includes(action);
  function show(action, item) {
    fail("");
    notify("");
    open({ action, item });
  }
  function close() {
    if (!busy) {
      open(null);
      fail("");
    }
  }
  function button(id, item, primary = false) {
    return (
      <button
        type="button"
        className={primary ? "primary" : "outline"}
        onClick={() => show(id, item)}
      >
        {id === "create" && <UserPlus />}
        {labels[id]}
      </button>
    );
  }
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const data = { action, id: modal.item?.id };
    for (const key of ["email", "name", "password", "current", "role", "code"])
      if (f.has(key)) data[key] = f.get(key);
    if (password && data.password !== f.get("repeat")) {
      fail(t("Kata sandi tidak cocok.", "Passwords do not match."));
      return;
    }
    wait(true);
    fail("");
    try {
      if (self) {
        const file = f.get("photo");
        if (f.has("clearPhoto")) data.avatar = "";
        else if (file?.size) {
          try {
            data.avatar = await photo(file);
          } catch {
            fail(
              t(
                "Pilih JPG, PNG atau WebP hingga 5 MB.",
                "Use JPG, PNG or WebP up to 5 MB.",
              ),
            );
            return;
          }
        }
      }
      const out = await request("/studio/admin/account", "", {
        method: "POST",
        body: JSON.stringify(data),
      });
      if (out.qr) {
        show("confirm", out);
        return;
      }
      if (out.codes) show("saved", out);
      else {
        open(null);
        notify(t("Perubahan tersimpan.", "Changes saved."));
      }
      await refresh();
    } catch (err) {
      fail(err.message);
    } finally {
      wait(false);
    }
  }
  const field = (name, label, type = "text", value = "") => (
    <label>
      {label}
      <input
        name={name}
        type={type}
        autoComplete={
          type === "password"
            ? name === "current"
              ? "current-password"
              : "new-password"
            : name === "code"
              ? "one-time-code"
              : "off"
        }
        defaultValue={value}
        required={name !== "name"}
        minLength={["password", "repeat"].includes(name) ? 12 : undefined}
        maxLength={
          name === "name"
            ? 80
            : name === "email"
              ? 254
              : name === "code"
                ? 64
                : 1024
        }
      />
    </label>
  );
  const codeLabel = t(
    "Kode autentikator atau pemulihan",
    "Authenticator or recovery code",
  );
  return (
    <div className="accounts">
      {note && <p role="status">{note}</p>}
      <section className="card account-row account-identity">
        <div className="account-picture">
          <Portrait me={me} />
        </div>
        <div className="account-copy">
          <h2>{me.name || me.email.split("@")[0]}</h2>
          <p>{me.email}</p>
        </div>
        <span className="account-role">{me.role}</span>
        {button("profile")}
      </section>
      <section className="card">
        <h2>
          <ShieldCheck />
          {t("Keamanan akun", "Account security")}
        </h2>
        <div className="account-row">
          <KeyRound />
          <div className="account-copy">
            <strong>{t("Kata sandi", "Password")}</strong>
            <p>
              {t(
                "Mengubah kata sandi akan mengakhiri sesi lain.",
                "Changing your password signs out other devices.",
              )}
            </p>
          </div>
          {button("password")}
        </div>
        <div className="account-row">
          <Smartphone />
          <div className="account-copy">
            <strong>
              {t("Autentikasi dua faktor", "Two-factor authentication")}
            </strong>
            <p>
              {me.mfa
                ? t(
                    "Aktif · " + me.remaining + " kode pemulihan tersisa",
                    "On · " + me.remaining + " recovery codes left",
                  )
                : t(
                    "Tambahkan verifikasi dengan aplikasi autentikator.",
                    "Add a verification step with an authenticator app.",
                  )}
            </p>
          </div>
          {me.mfa ? (
            <>
              {button("codes")}
              {button("disable")}
            </>
          ) : (
            button("enroll", null, true)
          )}
        </div>
      </section>
      <section className="card">
        <h2>
          <Monitor />
          {t("Sesi aktif", "Active sessions")} ({sessions.length})
        </h2>
        {sessions.map((s) => (
          <div key={s.id} className="account-row">
            <div className="account-copy">
              <div className="account-device">{device(s.device)}</div>
              <p>
                {t("Masuk", "Signed in")} ·{" "}
                {new Date(s.issued).toLocaleString(english ? "en-GB" : "id-ID")}
              </p>
            </div>
            {s.current ? (
              <span className="account-role">
                {t("Perangkat ini", "This device")}
              </span>
            ) : (
              button("revoke", s)
            )}
          </div>
        ))}
        {sessions.length > 1 && button("others")}
      </section>
      {me.role === "owner" && (
        <section className="card">
          <div className="account-row">
            <h2>
              <UsersRound />
              {t("Tim Studio", "Studio team")}
            </h2>
            {button("create", null, true)}
          </div>
          {!team.length && (
            <p>
              {t(
                "Anda satu-satunya administrator. Tambahkan anggota sesuai kebutuhan.",
                "You are the only administrator. Add team members as needed.",
              )}
            </p>
          )}
          {team.map((m) => (
            <div key={m.id} className="account-row">
              <div className="account-copy">
                <strong>{m.name || m.email}</strong>
                <p>
                  {m.name && m.email + " · "}2FA{" "}
                  {m.mfa ? t("aktif", "on") : t("nonaktif", "off")}
                </p>
              </div>
              <span className="account-role">{m.role}</span>
              {button("role", m)}
              {button("remove", m)}
            </div>
          ))}
        </section>
      )}
      {modal && (
        <Dialog key={action} close={close} title={labels[action]}>
          {action === "saved" ? (
            <div className="account-form">
              <p>
                {t(
                  "Simpan sekarang di tempat aman. Kode hanya ditampilkan sekali dan masing-masing berlaku satu kali.",
                  "Store these safely now. Each code is shown once and can be used once.",
                )}
              </p>
              <pre>{modal.item.codes.join("\n")}</pre>
              <button className="primary" onClick={close}>
                {t("Sudah disimpan", "Saved")}
              </button>
            </div>
          ) : (
            <form className="account-form" onSubmit={submit}>
              {modal.item?.email && <strong>{modal.item.email}</strong>}
              {action === "revoke" && (
                <div className="account-device">
                  {device(modal.item.device)}
                </div>
              )}
              {["others", "revoke", "remove", "role"].includes(action) && (
                <p>
                  {t(
                    "Sesi yang terdampak akan langsung berakhir.",
                    "Affected sessions will end immediately.",
                  )}
                </p>
              )}
              {(self || create) && (
                <>
                  {field(
                    "name",
                    t("Nama", "Name"),
                    "text",
                    self ? me.name : "",
                  )}
                  {field("email", "Email", "email", self ? me.email : "")}
                </>
              )}
              {self && (
                <>
                  <label>
                    {t(
                      "Foto profil · maksimum 5 MB",
                      "Profile photo · up to 5 MB",
                    )}
                    <input
                      type="file"
                      name="photo"
                      accept="image/jpeg,image/png,image/webp"
                    />
                  </label>
                  {me.avatar && (
                    <label className="account-check">
                      <input type="checkbox" name="clearPhoto" />
                      {t("Hapus foto", "Remove photo")}
                    </label>
                  )}
                </>
              )}
              {(create || action === "role") && (
                <RoleChoice initial={modal.item?.role || "viewer"} />
              )}
              {password && (
                <>
                  {field(
                    "password",
                    t(
                      "Kata sandi baru · minimal 12 karakter",
                      "New password · 12 characters minimum",
                    ),
                    "password",
                  )}
                  {field(
                    "repeat",
                    t("Ulangi kata sandi baru", "Repeat new password"),
                    "password",
                  )}
                </>
              )}
              {action === "confirm" && (
                <>
                  <p>
                    {t(
                      "Pindai QR atau masukkan kunci ini dalam 5 menit. Masukkan kode enam digit untuk mengaktifkan 2FA.",
                      "Scan or enter the key within 5 minutes. Verify a six-digit code to enable 2FA.",
                    )}
                  </p>
                  <img
                    className="account-qr"
                    src={modal.item.qr}
                    alt="QR 2FA"
                  />
                  <code>{modal.item.secret}</code>
                  {field("code", t("Kode enam digit", "Six-digit code"))}
                </>
              )}
              {action === "codes" && (
                <p>
                  {t(
                    "Semua kode pemulihan lama akan dibatalkan.",
                    "All previous recovery codes will be invalidated.",
                  )}
                </p>
              )}
              {proof && (
                <>
                  {field(
                    "current",
                    t("Kata sandi Anda saat ini", "Your current password"),
                    "password",
                  )}
                  {me.mfa && field("code", codeLabel)}
                </>
              )}
              {error && <p role="alert">{error}</p>}
              <button className="primary" disabled={busy}>
                {busy ? t("Memproses…", "Working…") : labels[action]}
              </button>
            </form>
          )}
        </Dialog>
      )}
    </div>
  );
}
function RoleChoice({ initial }) {
  const [role, select] = useState(initial);
  return (
    <label>
      {t("Peran", "Role")}
      <select name="role" value={role} onChange={(e) => select(e.target.value)}>
        {Object.keys(roles).map((k) => (
          <option key={k} value={k}>
            {k[0].toUpperCase() + k.slice(1)}
          </option>
        ))}
      </select>
      <small>{roles[role]}</small>
    </label>
  );
}
