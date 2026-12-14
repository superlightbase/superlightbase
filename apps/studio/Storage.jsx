import React, { useState } from "react";
import {
  HardDrive,
  Cloud,
  Folder,
  FolderPlus,
  Upload,
  Download,
  Trash2,
  FileText,
  FileImage,
  File,
  ShieldCheck,
  Lock,
  Search,
  Settings,
  ChevronRight,
} from "lucide-react";
import { Dialog, t, bytes, english } from "./common";
import "./storage.css";
const access = {
  private: t("Privat", "Private"),
  read: t("Baca", "Read"),
  upload: t("Baca dan unggah", "Read and upload"),
};
const labels = {
  move: t("Pindahkan ke S3", "Move to S3"),
  create: t("Buat bucket", "Create bucket"),
  settings: t("Izin bucket", "Bucket access"),
  upload: t("Unggah file", "Upload file"),
  file: t("Detail file", "File details"),
  remove: t("Hapus file?", "Delete file?"),
  drop: t("Hapus bucket?", "Delete bucket?"),
};
const restricted = t("Hanya admin", "Admins only");
const date = (iso) =>
  new Date(iso).toLocaleString(english ? "en-GB" : "id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  });
function Icon({ name }) {
  const Type = /\.(png|gif|jpg|jpeg|webp|svg)$/i.test(name)
    ? FileImage
    : /\.(md|txt|pdf|csv|docx?)$/i.test(name)
      ? FileText
      : File;
  return (
    <span className="file-icon">
      <Type />
    </span>
  );
}
export default function Storage({
  manager,
  controls,
  perform,
  api,
  list,
  busy,
  error,
  report,
  notice,
  notify,
}) {
  const { buckets, files, offset, query, more, max_size } = manager;
  const stats = manager.providers;
  const [destination, setDestination] = useState(manager.backend);
  const [testing, setTesting] = useState(false);
  const [connection, setConnection] = useState("");
  function testConnection() {
    perform(async (valid) => {
      setTesting(true);
      setConnection("");
      try {
        const { data } = await api("storage/providers/check", "POST");
        if (valid())
          setConnection(
            t("Bucket terjangkau", "Bucket reachable") +
              " · " +
              data.ms +
              " ms · " +
              new Date().toLocaleTimeString(english ? "en-GB" : "id-ID"),
          );
      } finally {
        if (valid()) setTesting(false);
      }
    });
  }
  const bucket = buckets.find((b) => b.name === manager.bucket);
  const [mode, dialog] = useState(""),
    [file, pick] = useState(null),
    [search, filter] = useState(query),
    [permission, grant] = useState("private"),
    [privateFile, restrict] = useState(false);
  const path = "storage/" + bucket?.name;
  const obj = path + "/files/" + file?.id;
  const deleting = mode === "remove" || mode === "drop";
  const invalid =
    mode === "upload" && (!file || !file.size || file.size > max_size);
  function open(action, item = null) {
    report("");
    notify("");
    dialog(action);
    pick(item);
    grant(bucket?.access || "private");
    restrict(!!item?.restricted);
    if (action === "create") grant("private");
  }
  function close() {
    if (!busy) {
      dialog("");
      pick(null);
      report("");
    }
  }
  function navigate(b, q = "", start = 0) {
    filter(q);
    perform((valid) => list(valid, q, start, undefined, b));
  }
  function download(item) {
    perform(async (valid) => {
      const { data } = await api(path + "/files/" + item.id);
      if (!valid()) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(data);
      link.download = item.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    });
  }
  function submit(e) {
    e.preventDefault();
    if (invalid || busy) return;
    const name = e.currentTarget.elements.bucketName?.value;
    perform(async (valid) => {
      let next = bucket?.name;
      let retained = false;
      switch (mode) {
        case "move":
          retained = (await api(obj + "/migrate", "POST", { confirm: file.id }))
            .data.local_retained;
          break;
        case "create":
          await api("storage", "POST", { name, access: permission });
          next = name;
          break;
        case "settings":
          await api(path, "PATCH", { access: permission });
          break;
        case "drop":
          await api(path, "DELETE");
          next = "";
          break;
        case "upload":
          await api(
            path + "/files",
            "POST",
            file,
            undefined,
            privateFile,
            destination,
          );
          break;
        case "file":
          await api(obj, "PATCH", { restricted: privateFile });
          break;
        case "remove":
          await api(obj, "DELETE");
          break;
        default:
          return;
      }
      if (!valid()) return;
      dialog("");
      pick(null);
      filter("");
      notify(
        mode === "move"
          ? retained
            ? t(
                "File dipindahkan, tetapi salinan lokal masih tersisa.",
                "Moved, but a local copy remains.",
              )
            : t(
                "File dipindahkan dan diverifikasi di S3.",
                "File moved and verified in S3.",
              )
          : mode === "upload"
            ? t("File berhasil diunggah.", "File uploaded.")
            : deleting
              ? t("Penghapusan selesai.", "Deleted.")
              : t("Perubahan disimpan.", "Changes saved."),
      );
      await list(valid, "", 0, undefined, next);
    });
  }
  return (
    <div className="storage">
      <section className="card">
        <header>
          <h2>{t("Penyimpanan", "Storage")}</h2>
          {controls}
          <button
            className="primary"
            disabled={busy}
            onClick={() => open("create")}
          >
            <FolderPlus />
            {labels.create}
          </button>
        </header>
        <div className="provider-grid">
          <section>
            <strong>
              <HardDrive />
              {t("Lokal", "Local")}
            </strong>
            <b>
              {bytes(stats.local.size)} · {stats.local.count} file
            </b>
            {stats.capacity > 0 && (
              <small>
                {t("Disk tersedia", "Disk free")} · {bytes(stats.free)}{" "}
                {t("dari", "of")} {bytes(stats.capacity)}
              </small>
            )}
          </section>
          <section>
            <strong>
              <Cloud />
              {stats.provider || "S3"}
            </strong>
            {stats.provider ? (
              <>
                <b>
                  {bytes(stats.cloud.size)} · {stats.cloud.count} file
                </b>
                <small>{stats.bucket}</small>
                {connection && <small role="status">{connection}</small>}
              </>
            ) : (
              <small>
                {t(
                  "Belum dikonfigurasi di server ini.",
                  "Not configured on this server.",
                )}
              </small>
            )}
          </section>
          {stats.provider && (
            <button
              className="outline"
              disabled={busy}
              onClick={testConnection}
            >
              {testing
                ? t("Menguji…", "Testing…")
                : t("Uji koneksi", "Test connection")}
            </button>
          )}
        </div>
        {stats.other.count > 0 && (
          <p>
            {stats.other.count}{" "}
            {t(
              "file pada tujuan S3 yang tidak aktif",
              "files on inactive S3 targets",
            )}{" "}
            · {bytes(stats.other.size)}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {!mode && error && <p role="alert">{error}</p>}
        <div className="store-layout">
          <div className="buckets">
            <h3>Bucket · {buckets.length}</h3>
            {buckets.map((b) => (
              <button
                disabled={busy}
                key={b.name}
                aria-pressed={bucket === b}
                onClick={() => navigate(b.name)}
              >
                <Folder />
                <b>{b.name}</b>
                <span>{b.count}</span>
              </button>
            ))}
            {buckets.length > 0 && (
              <select
                aria-label="Bucket"
                disabled={busy}
                value={bucket?.name || ""}
                onChange={(e) => navigate(e.target.value)}
              >
                {!bucket && <option value="">—</option>}
                {buckets.map((b) => (
                  <option key={b.name}>{b.name}</option>
                ))}
              </select>
            )}
            <p>
              {bytes(buckets.reduce((n, b) => n + b.size, 0))} ·{" "}
              {buckets.reduce((n, b) => n + b.count, 0)} file
            </p>
          </div>
          {!bucket ? (
            <div className="store-empty">
              <FolderPlus />
              <h2>
                {t("Pilih atau buat bucket", "Choose or create a bucket")}
              </h2>
              <p>
                {t(
                  "Bucket baru bersifat privat secara bawaan.",
                  "New buckets are private by default.",
                )}
              </p>
            </div>
          ) : (
            <div className="objects">
              <header>
                <div>
                  <h2>{bucket.name}</h2>
                  <p>
                    {access[bucket.access]} · {bucket.count} file ·{" "}
                    {bytes(bucket.size)}
                  </p>
                </div>
                <button
                  disabled={busy}
                  className="outline"
                  onClick={() => open("settings")}
                >
                  <Settings />
                  {labels.settings}
                </button>
                <button
                  disabled={busy}
                  className="primary"
                  onClick={() => open("upload")}
                >
                  <Upload />
                  {labels.upload}
                </button>
              </header>
              <form
                className="find-file"
                onSubmit={(e) => {
                  e.preventDefault();
                  navigate(bucket.name, search);
                }}
              >
                <input
                  type="search"
                  aria-label={t("Cari file", "Find files")}
                  placeholder={t("Cari nama file", "Search filenames")}
                  value={search}
                  onChange={(e) => filter(e.target.value)}
                />
                <button disabled={busy} className="outline">
                  <Search />
                  {t("Cari", "Search")}
                </button>
                {query && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => navigate(bucket.name)}
                  >
                    {t("Reset", "Reset")}
                  </button>
                )}
              </form>
              {!files.length && (
                <div className="store-empty">
                  <Folder />
                  <p>
                    {query
                      ? t("File tidak ditemukan.", "No matching files.")
                      : t(
                          "Bucket masih kosong. Unggah file pertama Anda.",
                          "This bucket is empty. Upload your first file.",
                        )}
                  </p>
                </div>
              )}
              {files.map((f) => (
                <div className="object" key={f.id}>
                  <button
                    disabled={busy}
                    className="object-main"
                    onClick={() => open("file", f)}
                  >
                    <Icon name={f.name} />
                    <span>
                      <b>{f.name}</b>
                      <small>
                        {f.backend === "s3"
                          ? f.available
                            ? "S3"
                            : t("S3 nonaktif", "S3 disabled")
                          : t("Lokal", "Local")}{" "}
                        · {bytes(f.size)} · {date(f.created)}
                      </small>
                    </span>
                    <span
                      className={
                        f.restricted || bucket.access === "private"
                          ? "neutral"
                          : "good"
                      }
                    >
                      {f.restricted || bucket.access === "private" ? (
                        <>
                          <Lock />
                          {restricted}
                        </>
                      ) : (
                        <>
                          <ShieldCheck />
                          API
                        </>
                      )}
                    </span>
                    <ChevronRight />
                  </button>
                  <button
                    disabled={busy || !f.available}
                    title={t("Unduh", "Download")}
                    aria-label={t("Unduh ", "Download ") + f.name}
                    onClick={() => download(f)}
                  >
                    <Download />
                  </button>
                  <button
                    className="remove"
                    disabled={busy || !f.available}
                    title={t("Hapus", "Delete")}
                    aria-label={t("Hapus ", "Delete ") + f.name}
                    onClick={() => open("remove", f)}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
              {(more || offset > 0) && (
                <footer>
                  <button
                    disabled={!offset || busy}
                    onClick={() => navigate(bucket.name, query, offset - 20)}
                  >
                    ← {t("Sebelumnya", "Previous")}
                  </button>
                  {offset / 20 + 1}
                  <button
                    disabled={!more || busy}
                    onClick={() => navigate(bucket.name, query, offset + 20)}
                  >
                    {t("Berikutnya", "Next")} →
                  </button>
                </footer>
              )}
            </div>
          )}
        </div>
      </section>
      <p className="store-note">
        {t(
          "Maksimal 8 MiB per file. Klik nama file untuk melihat ID, SHA-256 dan izin.",
          "Up to 8 MiB per file. Select a filename to view its ID, SHA-256 and permissions.",
        )}
      </p>
      {mode && (
        <Dialog title={labels[mode]} close={close}>
          <form onSubmit={submit}>
            {mode === "create" ? (
              <label>
                {t("Nama bucket", "Bucket name")}
                <input
                  name="bucketName"
                  required
                  maxLength={63}
                  pattern="[a-z]([a-z0-9_]|-){0,62}"
                  placeholder="reports"
                />
                <p>
                  {t(
                    "Awali dengan huruf kecil. Gunakan huruf kecil, angka, tanda hubung atau garis bawah.",
                    "Start with a lowercase letter. Use lowercase letters, digits, hyphens or underscores.",
                  )}
                </p>
              </label>
            ) : (
              <div className="row-id">
                <b>{bucket.name}</b>
                {file && <code>{file.name}</code>}
              </div>
            )}
            {(mode === "create" || mode === "settings") && (
              <>
                <label>
                  {t("Akses kunci aplikasi", "App key access")}
                  <select
                    value={permission}
                    onChange={(e) => grant(e.target.value)}
                  >
                    {Object.entries(access).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <p>
                  {permission === "private"
                    ? t(
                        "Hanya admin dapat mengakses bucket ini.",
                        "Only admins can access this bucket.",
                      )
                    : t(
                        "Izin berlaku untuk semua file, kecuali file khusus admin. Kunci aplikasi tidak dapat menghapus file.",
                        "Applies to all files except admin-only files. App keys cannot delete files.",
                      )}
                </p>
                {mode === "settings" && bucket.count === 0 && (
                  <button
                    className="remove"
                    type="button"
                    disabled={busy}
                    onClick={() => open("drop")}
                  >
                    <Trash2 />
                    {t("Hapus bucket kosong", "Delete empty bucket")}
                  </button>
                )}
              </>
            )}
            {mode === "move" && (
              <p>
                {t(
                  "Setelah SHA-256 diverifikasi, salinan lokal akan dihapus. ID dan izin tetap sama. Pastikan tujuan ini sesuai untuk file Anda.",
                  "The local copy will be removed after SHA-256 verification. ID and permissions stay unchanged. Confirm this destination is suitable for your file.",
                )}{" "}
                <b>
                  {stats.provider} · {stats.bucket}
                </b>
              </p>
            )}
            {mode === "upload" && (
              <>
                <label>
                  {t("Tujuan unggahan", "Upload to")}
                  <select
                    value={destination}
                    disabled={busy}
                    onChange={(e) => setDestination(e.target.value)}
                  >
                    <option value="local">{t("Lokal", "Local")}</option>
                    {stats.provider && (
                      <option value="s3">
                        {stats.provider} · {stats.bucket}
                      </option>
                    )}
                  </select>
                </label>
                <label>
                  {t("Pilih file", "Choose file")}
                  <input
                    type="file"
                    required
                    onChange={(e) => {
                      pick(e.target.files[0] || null);
                      report("");
                    }}
                  />
                </label>
                <p>
                  {file ? bytes(file.size) + " · " : ""}
                  {t(
                    "Ukuran 1 byte hingga 8 MiB. Nama harus unik dalam bucket.",
                    "1 byte to 8 MiB. The filename must be unique in this bucket.",
                  )}
                </p>
              </>
            )}
            {mode === "file" && (
              <div className="file-details">
                <p>
                  {bytes(file.size)} · {date(file.created)}
                </p>
                <p>ID</p>
                <code>{file.id}</code>
                <p>SHA-256</p>
                <code>{file.sha256}</code>
                {stats.provider && file.backend === "local" && (
                  <button
                    className="outline"
                    type="button"
                    disabled={busy || privateFile !== file.restricted}
                    onClick={() => open("move", file)}
                  >
                    <Cloud />
                    {labels.move}
                  </button>
                )}
              </div>
            )}
            {(mode === "upload" || mode === "file") && (
              <>
                <label className="private-file">
                  <input
                    type="checkbox"
                    checked={privateFile}
                    onChange={(e) => restrict(e.target.checked)}
                  />
                  {restricted}
                </label>
                <p>
                  {privateFile
                    ? t(
                        "File tetap privat meski akses bucket berubah.",
                        "This file stays private if bucket access changes.",
                      )
                    : t(
                        "File mengikuti izin bucket.",
                        "This file inherits bucket permissions.",
                      )}
                </p>
              </>
            )}
            {deleting && (
              <p>
                {t(
                  "Penghapusan ini permanen dan tidak dapat dibatalkan.",
                  "This deletion is permanent and cannot be undone.",
                )}
              </p>
            )}
            {error && <p role="alert">{error}</p>}
            <footer className="actions">
              <button type="button" disabled={busy} onClick={close}>
                {t("Batal", "Cancel")}
              </button>
              <button
                type="submit"
                className={deleting ? "danger" : "primary"}
                disabled={busy || invalid}
              >
                {busy
                  ? t("Memproses…", "Working…")
                  : deleting
                    ? t("Hapus permanen", "Delete permanently")
                    : mode === "upload" || mode === "create" || mode === "move"
                      ? labels[mode]
                      : t("Simpan", "Save")}
              </button>
            </footer>
          </form>
        </Dialog>
      )}
    </div>
  );
}
