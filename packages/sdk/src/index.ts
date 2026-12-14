import {
  authorize,
  providerName,
  type OAuthProvider,
  type LinkedIdentity,
} from "./oauth.js";
export type { OAuthProvider, LinkedIdentity } from "./oauth.js";
import { manage, type TokenSource, type SessionStore } from "./session.js";
export type { AuthEvent, SessionStore } from "./session.js";
import { identifier, table, type JsonRequest } from "./query.js";
import { channel } from "./realtime.js";
export type { Subscription } from "./realtime.js";
export type Identity = { id: string; email: string; session_id: string };
export type Session = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: Identity;
};
type Challenge = { mfa_required: true; challenge: string; expires_in: number };
export class MFARequiredError extends Error {
  #complete: (code: string) => Promise<Session>;
  constructor(
    complete: (code: string) => Promise<Session>,
    readonly expiresIn: number,
  ) {
    super("Second factor required");
    this.name = "MFARequiredError";
    this.#complete = complete;
  }
  verify(code: string) {
    return this.#complete(code);
  }
}
export type Credentials = { email: string; password: string };
export type SessionInfo = {
  id: string;
  current: boolean;
  created_at: string;
  expires_at: string;
};
export type UploadedFile = {
  id: string;
  name: string;
  size: number;
  sha256: string;
};
export type StoredFile = UploadedFile & {
  created: string;
  restricted: boolean;
  backend: "local" | "s3";
  available: boolean;
};
export class SuperlightbaseError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter: string | null,
  ) {
    super(message);
    this.name = "SuperlightbaseError";
  }
}
function checked(token: string | undefined) {
  if (typeof token !== "string" || !/^\S+$/.test(token))
    throw new TypeError("Missing or invalid credential");
  return token;
}
function transport(origin: string, token?: string) {
  async function send(path: string, init: RequestInit) {
    const headers = new Headers(init.headers);
    if (token !== undefined)
      headers.set("Authorization", "Bearer " + checked(token));
    const response = await fetch(origin + path, {
      ...init,
      headers,
      redirect: "error",
      credentials: "omit",
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new SuperlightbaseError(
        typeof body?.error === "string"
          ? body.error
          : "HTTP " + response.status,
        response.status,
        response.headers.get("Retry-After"),
      );
    }
    return response;
  }
  const json: JsonRequest = async (path, method = "GET", data) => {
    const response = await send(path, {
      method,
      ...(data === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          }),
    });
    return response.json();
  };
  return { send, json };
}
function dataClient(origin: string, token?: string | TokenSource) {
  const request: JsonRequest = async (...args) =>
    transport(
      origin,
      typeof token === "object" ? await token.read() : checked(token),
    ).json(...args);
  return {
    from: <T extends object = Record<string, unknown>>(name: string) =>
      table<T>(request, name),
    rpc: <T = unknown>(name: string, args: object = {}) =>
      request<T>("/rest/v1/rpc/" + identifier(name), "POST", args),
    realtime: <T extends object = Record<string, unknown>>(name: string) =>
      channel<T>(
        origin,
        identifier(name),
        typeof token === "object" ? token : checked(token),
      ),
  };
}
function userClient(origin: string, jwt: string | TokenSource) {
  if (typeof jwt === "string") checked(jwt);
  const json: JsonRequest = async (...args) =>
    transport(origin, typeof jwt === "string" ? jwt : await jwt.read()).json(
      ...args,
    );
  return {
    ...dataClient(origin, jwt),
    auth: {
      mfa: {
        status: () =>
          json<{ enabled: boolean; remaining: number }>("/auth/v1/mfa"),
        enroll: () =>
          json<{ secret: string; uri: string; qr: string }>(
            "/auth/v1/mfa/enroll",
            "POST",
          ),
        confirm: (code: string) =>
          json<{ recovery_codes: string[] }>("/auth/v1/mfa/confirm", "POST", {
            code,
          }),
        regenerate: (code: string) =>
          json<{ recovery_codes: string[] }>("/auth/v1/mfa/recovery", "POST", {
            code,
          }),
        disable: (code: string) =>
          json<{ ok: boolean }>("/auth/v1/mfa/disable", "POST", { code }),
      },
      identities: () => json<LinkedIdentity[]>("/auth/v1/identities"),
      linkIdentity: (provider: OAuthProvider, signal?: AbortSignal) =>
        authorize<{ ok: boolean }>(origin, json, provider, signal),
      unlinkIdentity: (provider: OAuthProvider) =>
        json<{ ok: boolean }>(
          "/auth/v1/identities/" + providerName(provider),
          "DELETE",
        ),
      requestVerification: () =>
        json<{ ok: boolean }>("/auth/v1/request-verification", "POST"),
      verifyEmail: (code: string) =>
        json<{ ok: boolean }>("/auth/v1/verify-email", "POST", { code }),
      emailStatus: () => json<{ verified: boolean }>("/auth/v1/email-status"),
      me: () => json<Identity>("/auth/v1/me"),
      sessions: () => json<SessionInfo[]>("/auth/v1/sessions"),
      logout: () => json<{ ok: boolean }>("/auth/v1/logout", "POST"),
      revokeSession(id: string) {
        if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
          throw new TypeError("Invalid session ID");
        return json<{ ok: boolean }>("/auth/v1/sessions/" + id, "DELETE");
      },
    },
  };
}
function bucket(origin: string, key: string, name: string) {
  if (!/^[a-z][a-z0-9_-]{0,62}$/.test(name))
    throw new TypeError("Invalid bucket");
  const path = "/storage/v1/" + name + "/files";
  const { send, json } = transport(origin, key);
  return {
    list({ q = "", offset = 0 }: { q?: string; offset?: number } = {}) {
      if (!Number.isSafeInteger(offset) || offset < 0)
        throw new RangeError("Invalid offset");
      return json<{ files: StoredFile[]; more: boolean }>(
        path + "?" + new URLSearchParams({ q, offset: String(offset) }),
      );
    },
    async upload(
      filename: string,
      data: Blob | ArrayBuffer | Uint8Array,
    ): Promise<UploadedFile> {
      if (
        !filename ||
        /[\\/\x00-\x1f]/.test(filename) ||
        new TextEncoder().encode(filename).length > 255
      )
        throw new TypeError("Invalid filename");
      const body = data instanceof Uint8Array ? new Uint8Array(data) : data;
      const size = body instanceof Blob ? body.size : body.byteLength;
      if (!size || size > 8388608) throw new RangeError("Invalid file size");
      const response = await send(path, {
        method: "POST",
        headers: {
          "X-File-Name": encodeURIComponent(filename),
          "Content-Type": "application/octet-stream",
        },
        body,
      });
      return response.json();
    },
    async download(id: string) {
      if (!/^[A-Z2-7]{26}$/.test(id)) throw new TypeError("Invalid file ID");
      return (await send(path + "/" + id, {})).arrayBuffer();
    },
  };
}
export function createClient(url: string, apiKey?: string) {
  const base = new URL(url);
  if (
    !["http:", "https:"].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.pathname !== "/" ||
    base.search ||
    base.hash
  )
    throw new TypeError("Expected HTTP(S) origin");
  const { origin } = base;
  const { json } = transport(origin);
  function requireSession(result: Session | Challenge): Session {
    if ("mfa_required" in result) {
      throw new MFARequiredError(
        (code) =>
          json<Session>("/auth/v1/mfa/verify", "POST", {
            challenge: result.challenge,
            code,
          }),
        result.expires_in,
      );
    }
    return result;
  }
  const pending = new Map<string, Promise<Session>>();
  function refresh(refreshToken: string) {
    checked(refreshToken);
    const active = pending.get(refreshToken);
    if (active) return active;
    const result = json<Session>("/auth/v1/refresh", "POST", {
      refresh_token: refreshToken,
    }).finally(() => pending.delete(refreshToken));
    pending.set(refreshToken, result);
    return result;
  }
  const key = "superlightbase:" + origin + ":session";
  function manageSession(session: Session, store?: SessionStore) {
    const state = manage(session, refresh, key, store);
    const user = userClient(origin, state.source);
    return {
      ...user,
      dispose: state.dispose,
      auth: {
        ...user.auth,
        mfa: {
          ...user.auth.mfa,
          async disable(code: string) {
            const result = await user.auth.mfa.disable(code);
            state.signOut();
            return result;
          },
        },
        refresh: state.refresh,
        getSession: state.getSession,
        onAuthStateChange: state.onAuthStateChange,
        async logout() {
          try {
            return await user.auth.logout();
          } finally {
            state.signOut();
          }
        },
        async revokeSession(id: string) {
          const result = await user.auth.revokeSession(id);
          if (id === state.getSession()?.user.session_id) state.signOut();
          return result;
        },
      },
    };
  }
  return {
    ...dataClient(origin, apiKey),
    asUser: (jwt: string) => userClient(origin, checked(jwt)),
    auth: {
      signInWithOAuth: (provider: OAuthProvider, signal?: AbortSignal) =>
        authorize<Session | Challenge>(origin, json, provider, signal).then(
          requireSession,
        ),
      forgotPassword: (email: string) =>
        json<{ ok: boolean }>("/auth/v1/forgot-password", "POST", { email }),
      resetPassword: (input: Credentials & { code: string }) =>
        json<{ ok: boolean }>("/auth/v1/reset-password", "POST", input),
      signUp: (input: Credentials) =>
        transport(origin, checked(apiKey)).json<Session>(
          "/auth/v1/signup",
          "POST",
          input,
        ),
      login: (input: Credentials) =>
        json<Session | Challenge>("/auth/v1/login", "POST", input).then(
          requireSession,
        ),
      refresh,
      manageSession,
      restoreSession(store: SessionStore) {
        const raw = store.getItem(key);
        if (!raw) return null;
        return manageSession(JSON.parse(raw), store);
      },
    },
    storage: { from: (name: string) => bucket(origin, checked(apiKey), name) },
  };
}
