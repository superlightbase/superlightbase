import type { Session } from "./index.js";

export type SessionStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type AuthEvent =
  "INITIAL_SESSION" | "TOKEN_REFRESHED" | "SIGNED_OUT" | "REFRESH_FAILED";
type Listener = (event: AuthEvent, session: Session | null) => void;
export type TokenSource = {
  read: () => Promise<string>;
  watch: (callback: (active: boolean) => void) => () => void;
};
function expiry(session: Session) {
  const raw = session.access_token.split(".")[1];
  const { exp } = JSON.parse(atob(raw.replace(/-/g, "+").replace(/_/g, "/")));
  if (
    !Number.isSafeInteger(exp) ||
    !session.user?.session_id ||
    !session.refresh_token ||
    !Number.isFinite(session.expires_in)
  )
    throw new TypeError("Invalid session");
  return exp * 1000;
}
// One timer per origin and storage adapter within this JavaScript context.
const activeStores = new WeakMap<SessionStore, Set<string>>();
export function manage(
  initial: Session,
  rotate: (token: string) => Promise<Session>,
  key: string,
  store?: SessionStore,
) {
  let session: Session | null = structuredClone(initial);
  let deadline = expiry(session);
  const slots = store
    ? (activeStores.get(store) ?? new Set<string>())
    : undefined;
  if (slots?.has(key)) throw new Error("Session storage already in use");
  let stored: string | null = null;
  let timer: ReturnType<typeof setTimeout>;
  let pending: Promise<Session> | undefined;
  const listeners = new Set<Listener>();
  const watchers = new Set<(active: boolean) => void>();
  function notify(event: AuthEvent) {
    for (const cb of watchers) cb(!!session);
    for (const cb of listeners) {
      try {
        cb(event, structuredClone(session));
      } catch (error) {
        queueMicrotask(() => {
          throw error;
        });
      }
    }
  }
  function stop(event: AuthEvent, remove = true) {
    if (!session) return;
    clearTimeout(timer);
    session = null;
    try {
      slots?.delete(key);
      if (remove && store && stored !== null && store.getItem(key) === stored)
        store.removeItem(key);
    } finally {
      notify(event);
      watchers.clear();
      listeners.clear();
    }
  }
  function schedule() {
    if (!session) return;
    if (store) {
      if (pending && store.getItem(key) !== null)
        throw new Error("Stored session changed");
      stored = JSON.stringify(session);
      store.setItem(key, stored);
    }
    const lead = Math.min(60000, session.expires_in * 500);
    const delay = Math.max(0, deadline - Date.now() - lead);
    timer = setTimeout(() => {
      void refresh().catch(() => {});
    }, delay);
  }
  function refresh(): Promise<Session> {
    if (!session) return Promise.reject(new Error("Session ended"));
    if (pending) return pending;
    clearTimeout(timer);
    const current = session;
    // A lost response may already have consumed the refresh token.
    pending = Promise.resolve()
      .then(async () => {
        if (!session) throw new Error("Session ended");
        if (store) {
          if (store.getItem(key) !== stored)
            throw new Error("Stored session changed");
          store.removeItem(key);
          stored = null;
        }
        const next = await rotate(current.refresh_token);
        if (
          !session ||
          next.user.session_id !== current.user.session_id ||
          next.user.id !== current.user.id
        )
          throw new Error("Session changed");
        deadline = expiry(next);
        if (deadline <= Date.now()) throw new Error("Expired session");
        session = structuredClone(next);
        schedule();
        notify("TOKEN_REFRESHED");
        return next;
      })
      .catch((err) => {
        stop("REFRESH_FAILED");
        throw err;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  }
  const source: TokenSource = {
    async read() {
      if (!session) throw new Error("Session ended");
      if (pending || Date.now() >= deadline) await refresh();
      if (!session) throw new Error("Session ended");
      return session.access_token;
    },
    watch(fn) {
      watchers.add(fn);
      return () => {
        watchers.delete(fn);
      };
    },
  };
  schedule();
  if (store && slots) {
    slots.add(key);
    activeStores.set(store, slots);
  }
  return {
    source,
    refresh,
    onAuthStateChange(fn: Listener) {
      if (session) listeners.add(fn);
      fn("INITIAL_SESSION", structuredClone(session));
      return () => {
        listeners.delete(fn);
      };
    },
    getSession: () => structuredClone(session),
    signOut: () => stop("SIGNED_OUT"),
    dispose: () => stop("SIGNED_OUT", !store || !!pending),
  };
}
