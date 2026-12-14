import type { TokenSource } from "./session.js";
type Mode = "notify" | "poll";
type Key = Record<string, unknown>;
type Events<T> = {
  INSERT: { type: "INSERT"; key: Key; record: T };
  UPDATE: { type: "UPDATE"; key: Key; record: T };
  DELETE: { type: "DELETE"; key: Key };
  SNAPSHOT: { type: "SNAPSHOT"; records: T[] };
  MODE: { type: "MODE"; mode: Mode };
};
export type Subscription = {
  visible: number;
  mode: Mode;
  unsubscribe: () => void;
  closed: Promise<{ code: number; reason: string }>;
};
export interface Channel<T> {
  on<E extends keyof Events<T>>(
    type: E,
    callback: (event: Events<T>[E]) => void,
  ): Channel<T>;
  subscribe(options?: {
    reconnect?: boolean;
    snapshot?: boolean;
  }): Promise<Subscription>;
}
export function channel<T>(
  origin: string,
  table: string,
  token: string | TokenSource,
) {
  const listeners: Array<(event: Events<T>[keyof Events<T>]) => void> = [];
  const stream: Channel<T> = {
    on<E extends keyof Events<T>>(
      type: E,
      callback: (event: Events<T>[E]) => void,
    ) {
      listeners.push((event) => {
        if (event.type === type) callback(event as Events<T>[E]);
      });
      return stream;
    },
    subscribe({
      reconnect = false,
      snapshot = false,
    } = {}): Promise<Subscription> {
      return new Promise((resolve, reject) => {
        let socket: WebSocket | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let generation = 0,
          attempts = 0,
          ended = false;
        let handle: Subscription | undefined;
        let finish: (info: { code: number; reason: string }) => void;
        const closed = new Promise<{ code: number; reason: string }>((done) => {
          finish = done;
        });
        const unwatch =
          typeof token === "string"
            ? undefined
            : token.watch((active) => {
                if (!active) return stop(4401, "Session ended");
                void connect();
              });
        function reset() {
          generation++;
          clearTimeout(timer);
          const old = socket;
          socket = undefined;
          old?.close(1000);
        }
        function stop(code: number, reason: string) {
          if (ended) return;
          ended = true;
          unwatch?.();
          reset();
          if (!handle) reject(new Error("Realtime closed (" + code + ")"));
          finish({ code, reason });
        }
        function retry(code: number, reason: string) {
          if (
            !reconnect ||
            ![1001, 1006, 1011, 1012, 1013].includes(code) ||
            attempts >= 5
          )
            return stop(code, reason);
          reset();
          const delay = 500 * 2 ** attempts++ + Math.floor(Math.random() * 250);
          timer = setTimeout(connect, delay);
        }
        async function connect() {
          if (ended) return;
          reset();
          const id = generation;
          let bearer: string;
          try {
            bearer = typeof token === "string" ? token : await token.read();
          } catch {
            if (id === generation) stop(4401, "Session ended");
            return;
          }
          if (id !== generation) return;
          let ws: WebSocket;
          try {
            ws = socket = new WebSocket(
              origin.replace(/^http/, "ws") + "/realtime/v1",
            );
          } catch {
            stop(1006, "Socket unavailable");
            return;
          }
          let ready = false;
          timer = setTimeout(() => retry(1006, "Handshake timeout"), 10000);
          ws.onopen = () => {
            if (id === generation)
              ws.send(
                JSON.stringify({
                  table,
                  token: bearer,
                  status: true,
                  ...(snapshot ? { snapshot: true } : {}),
                }),
              );
          };
          ws.onclose = (e) => {
            if (id === generation) retry(e.code, e.reason);
          };
          ws.onmessage = (e) => {
            if (id !== generation) return;
            let event;
            try {
              event = JSON.parse(e.data);
            } catch {
              stop(4000, "Invalid JSON");
              return;
            }
            if (event?.type === "READY" && !ready) {
              clearTimeout(timer);
              if (
                snapshot &&
                (!Array.isArray(event.records) ||
                  event.records.length !== event.visible)
              ) {
                stop(4000, "Snapshot unavailable");
                return;
              }
              ready = true;
              attempts = 0;
              if (!handle) {
                handle = {
                  visible: event.visible,
                  mode: event.mode,
                  unsubscribe: () => stop(1000, ""),
                  closed,
                };
                resolve(handle);
              } else {
                handle.visible = event.visible;
                handle.mode = event.mode;
              }
              if (snapshot)
                for (const listener of listeners)
                  listener({ type: "SNAPSHOT", records: event.records });
            } else if (ready && event?.type) {
              if (event.type === "MODE" && handle) handle.mode = event.mode;
              for (const listener of listeners) listener(event);
            }
          };
        }
        void connect();
      });
    },
  };
  return stream;
}
