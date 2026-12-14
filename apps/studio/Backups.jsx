import React, { useEffect, useState } from "react";
import {
  Archive,
  CalendarClock,
  ShieldCheck,
  RotateCcw,
  HardDrive,
  Cloud,
  LockKeyhole,
  Plus,
} from "lucide-react";
import { Dialog, t, bytes, english } from "./common";
import "./backups.css";

const labels = {
  create: t("Buat backup", "Create backup"),
  verify: t("Verifikasi", "Verify"),
  restore: t("Pulihkan", "Restore"),
  schedule: t("Jadwal harian", "Daily schedule"),
};
const when = (value) =>
  new Date(value).toLocaleString(english ? "en-GB" : "id-ID", {
    dateStyle: "medium",
    timeStyle: "medium",
  });
export default function Backups({
  manager,
  controls,
  perform,
  api,
  reload,
  busy,
  error,
  report,
}) {
  const { items, schedule, job, s3, timezone, dir } = manager;
  const localItems = items.filter((i) => i.local);
  const [mode, setMode] = useState("");
  const [item, select] = useState(null);
  const [remote, mirror] = useState(false);
  const [at, setAt] = useState("");
  const [enabled, enable] = useState(false);
  const [confirm, type] = useState("");
  const locked = busy || job.running;
  const creating = mode === "create" || mode === "schedule";
  useEffect(() => {
    if (!job.running || busy || error) return;
    const id = setTimeout(() => perform(reload), 1200);
    return () => clearTimeout(id);
  }, [manager, busy, error]);
  function open(action, archive = null) {
    report("");
    select(archive);
    setMode(action);
    type("");
    enable(!!schedule.at);
    setAt(schedule.at || "02:00");
    mirror(
      archive ? !archive.local : action === "schedule" && s3 && schedule.s3,
    );
  }
  function submit(e) {
    e.preventDefault();
    if (locked) return;
    perform(async (valid) => {
      if (mode === "schedule")
        await api("backups/schedule", "PUT", {
          at: enabled ? at : "",
          s3: enabled && remote,
        });
      else
        await api("backups", "POST", {
          action: mode,
          id: item?.id,
          s3: remote,
          confirm,
        });
      if (valid()) {
        setMode("");
        await reload(valid);
      }
    });
  }
  return (
    <section className="backups card">
      <header>
        <h2>{t("Backup & pemulihan", "Backup & restore")}</h2>
        {controls}
        <button
          className="primary"
          disabled={locked}
          onClick={() => open("create")}
        >
          <Plus />
          {labels.create}
        </button>
      </header>
      <div className="backup-overview">
        <div>
          <HardDrive />
          <span>{t("Arsip lokal", "Local archives")}</span>
          <b>
            {localItems.length} ·{" "}
            {bytes(localItems.reduce((n, i) => n + i.size, 0))}
          </b>
        </div>
        <div>
          <CalendarClock />
          <span>{labels.schedule}</span>
          <b>
            {schedule.at
              ? schedule.at + " " + timezone + (schedule.s3 ? " · S3" : "")
              : t("Nonaktif", "Off")}
          </b>
        </div>
        <button
          className="outline"
          disabled={locked}
          onClick={() => open("schedule")}
        >
          {t("Atur jadwal", "Edit schedule")}
        </button>
      </div>
      {error && !mode && <p role="alert">{error}</p>}
      {job.action && (
        <div className="backup-result" role={job.error ? "alert" : "status"}>
          {labels[job.action]} · {job.id} ·{" "}
          {job.s3 ? "S3" : t("Lokal", "Local")} ·{" "}
          {job.running
            ? t("Sedang diproses…", "In progress…")
            : job.error || t("Selesai", "Completed")}
          {job.database && (
            <p>
              {t("Database baru", "New database")} <code>{job.database}</code>
              <br />
              Storage{" "}
              <code>
                {dir}/{job.database}
              </code>
            </p>
          )}
        </div>
      )}
      <h3>{t("Riwayat backup", "Backup history")}</h3>
      {!items.length && (
        <div className="backup-empty">
          <Archive />
          <b>{t("Belum ada backup", "No backups yet")}</b>
          <p>
            {t(
              "Simpan PostgreSQL dan semua file Storage dalam satu arsip terenkripsi.",
              "Save PostgreSQL and all Storage files in one encrypted archive.",
            )}
          </p>
        </div>
      )}
      {items.map((i) => (
        <div className="backup-row" key={i.id}>
          <div className="shield">{i.s3 ? <Cloud /> : <Archive />}</div>
          <div>
            <b>{when(i.created)}</b>
            <small>
              {bytes(i.size)} ·{" "}
              {!i.local
                ? "S3"
                : i.s3
                  ? t("Lokal + S3", "Local + S3")
                  : t("Lokal", "Local")}{" "}
              · {i.id}
            </small>
          </div>
          <button
            className="outline"
            disabled={locked || (!i.available && !i.local)}
            onClick={() => open("verify", i)}
          >
            <ShieldCheck />
            {labels.verify}
          </button>
          <button
            className="outline"
            disabled={locked || (!i.available && !i.local)}
            onClick={() => open("restore", i)}
          >
            <RotateCcw />
            {labels.restore}
          </button>
        </div>
      ))}
      <footer>
        <LockKeyhole />
        <div>
          {t(
            "Simpan salinan kunci secara terpisah. Tanpa kunci ini, backup tidak bisa dipulihkan.",
            "Keep a separate copy of the key. Backups cannot be restored without it.",
          )}
          <code>{dir}/backup.key</code>
        </div>
      </footer>
      {mode && (
        <Dialog title={labels[mode]} close={() => !busy && open("")}>
          <form onSubmit={submit}>
            {item && (
              <div className="row-id">
                <b>{when(item.created)}</b>
                <code>{item.id}</code>
              </div>
            )}
            {mode === "schedule" && (
              <>
                <label className="backup-check">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => enable(e.target.checked)}
                  />
                  {t("Aktifkan backup harian", "Enable daily backups")}
                </label>
                {enabled && (
                  <label>
                    {t("Jam server", "Server time")} · {timezone}
                    <input
                      required
                      type="time"
                      value={at}
                      onChange={(e) => setAt(e.target.value)}
                    />
                  </label>
                )}
                <p>
                  {t(
                    "Core pada port ini harus aktif pada jam tersebut. Arsip lama disimpan sampai dihapus secara manual.",
                    "Core must be running on this port at the scheduled time. Old archives are kept until removed manually.",
                  )}
                </p>
              </>
            )}
            {(mode !== "schedule" || enabled) && (
              <label>
                {creating ? t("Tujuan", "Destination") : t("Sumber", "Source")}
                <select
                  value={remote ? "s3" : "local"}
                  onChange={(e) => mirror(e.target.value === "s3")}
                >
                  {(creating || item?.local) && (
                    <option value="local">{t("Lokal", "Local")}</option>
                  )}
                  {(creating ? s3 : item?.available) && (
                    <option value="s3">
                      {creating
                        ? t("Lokal + salinan S3", "Local + S3 copy")
                        : "S3"}
                    </option>
                  )}
                </select>
              </label>
            )}
            {mode === "create" && (
              <p>
                {t(
                  "Arsip mencakup database dan semua file. Perubahan Storage akan menunggu hingga penyalinan selesai.",
                  "Includes the database and all files. Storage changes wait until copying finishes.",
                )}
              </p>
            )}
            {mode === "verify" && (
              <p>
                {t(
                  "Periksa enkripsi, integritas arsip dan daftar isi PostgreSQL.",
                  "Check encryption, archive integrity and the PostgreSQL table of contents.",
                )}
              </p>
            )}
            {mode === "restore" && (
              <>
                <p>
                  {t(
                    "Core akan membuat database baru dan memulihkan semua file ke folder lokal terpisah. Database aktif tetap digunakan. Sesi lama tidak dipulihkan.",
                    "Core will create a new database and a separate local file directory. The active database stays in use. Existing sessions are excluded.",
                  )}
                </p>
                <label>
                  {t(
                    "Ketik PULIHKAN untuk melanjutkan",
                    "Type PULIHKAN to continue",
                  )}
                  <input
                    required
                    autoComplete="off"
                    value={confirm}
                    onChange={(e) => type(e.target.value)}
                  />
                </label>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <footer className="actions">
              <button type="button" disabled={busy} onClick={() => open("")}>
                {t("Batal", "Cancel")}
              </button>
              <button
                type="submit"
                className="primary"
                disabled={
                  locked || (mode === "restore" && confirm !== "PULIHKAN")
                }
              >
                {mode === "schedule" ? t("Simpan", "Save") : labels[mode]}
              </button>
            </footer>
          </form>
        </Dialog>
      )}
    </section>
  );
}
