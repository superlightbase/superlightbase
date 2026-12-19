import { parseRows } from "./row";
import React, { useRef, useEffect } from "react";
import { X } from "lucide-react";
export const english = localStorage.lang === "en";
export const t = (id, en) => (english ? en : id);
export function bytes(n) {
  let i = 0;
  while (n >= 1024 && i < 4) {
    i++;
    n /= 1024;
  }
  return (
    n.toLocaleString(english ? "en" : "id", { maximumFractionDigits: 2 }) +
    " " +
    ["B", "KB", "MB", "GB", "TB"][i]
  );
}
export async function request(url, key, options = {}) {
  const studio =
    url === "/studio/admin/account" ||
    url === "/studio/admin/storage/usage" ||
    url === "/studio/live" ||
    url === "/studio/overview";
  const res = await fetch(url, {
    ...options,
    cache: "no-store",
    redirect: "error",
    headers: {
      ...(studio ? { "X-SLB-Studio": "1" } : {}),
      ...(key ? { Authorization: "Bearer " + key } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (studio && res.status === 401)
    window.dispatchEvent(new Event("studio-expired"));
  const body =
    res.ok &&
    (url === "/studio/query" ||
      (url.startsWith("/rest/v1/") && !options.method))
      ? parseRows(await res.text())
      : await res.json();
  if (!res.ok) throw Error(body.error || res.status);
  return body;
}
export function Dialog({ close, title, children }) {
  const ref = useRef();
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section>
        <header>
          <h2>{title}</h2>
          <button aria-label={t("Tutup", "Close")} onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  );
}
