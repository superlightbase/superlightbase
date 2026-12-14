import type { JsonRequest } from "./query.js";

export type OAuthProvider = "google" | "github";
export type LinkedIdentity = { provider: OAuthProvider; created_at: string };

export function providerName(name: OAuthProvider) {
  if (name !== "google" && name !== "github")
    throw new TypeError("Unsupported provider");
  return name;
}
function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export async function authorize<T>(
  origin: string,
  request: JsonRequest,
  provider: OAuthProvider,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const path = "/auth/v1/oauth/" + providerName(provider);
  if (
    typeof window === "undefined" ||
    location.origin !== origin ||
    !globalThis.crypto?.subtle ||
    typeof BroadcastChannel === "undefined"
  )
    throw new Error("OAuth requires a secure same-origin browser");
  const popup = window.open(
    "about:blank",
    "_blank",
    "popup,width=520,height=720",
  );
  if (!popup) throw new Error("OAuth popup blocked");
  let channel: BroadcastChannel | undefined;
  let timeout: number | undefined;
  let cancel: (() => void) | undefined;
  try {
    popup.opener = null;
    const verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = encode(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(verifier),
        ),
      ),
    );
    const { url, state } = await request<{ url: string; state: string }>(
      path + "/start",
      "POST",
      { challenge },
    );
    const target = new URL(url);
    if (
      target.origin !==
        (provider === "google"
          ? "https://accounts.google.com"
          : "https://github.com") ||
      target.searchParams.get("redirect_uri") !== origin + path + "/callback" ||
      target.searchParams.get("state") !== state
    )
      throw new Error("OAuth origin mismatch");
    const pipe = (channel = new BroadcastChannel("slb-oauth-" + state));
    const code = await new Promise<string>((resolve, reject) => {
      pipe.onmessage = ({ data }) => {
        if (data?.state !== state || data?.provider !== provider) return;
        if (data.error || !data.code)
          reject(new Error("OAuth authorization denied"));
        else resolve(data.code);
      };
      timeout = window.setTimeout(
        () => reject(new Error("OAuth timeout")),
        300000,
      );
      // COOP may mark the window as closed while the user is still signing in.
      signal?.throwIfAborted();
      cancel = () => reject(signal?.reason);
      signal?.addEventListener("abort", cancel, { once: true });
      popup.location.replace(target.href);
    });
    pipe.close();
    signal?.throwIfAborted();
    return await request<T>(path + "/exchange", "POST", {
      state,
      code,
      verifier,
    });
  } finally {
    if (cancel) signal?.removeEventListener("abort", cancel);
    window.clearTimeout(timeout);
    channel?.close();
    if (!popup.closed) popup.close();
  }
}
