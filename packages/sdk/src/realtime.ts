type Mode = "notify" | "poll";
type Key = Record<string, unknown>;
type Events<T> = {
  INSERT: { type: "INSERT"; key: Key; record: T };
  UPDATE: { type: "UPDATE"; key: Key; record: T };
  DELETE: { type: "DELETE"; key: Key };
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
  subscribe(): Promise<Subscription>;
}
export function channel<T>(origin: string, table: string, token: string) {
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
    subscribe(): Promise<Subscription> {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(
          origin.replace(/^http/, "ws") + "/realtime/v1",
        );
        let ready = false;
        let finish: (info: { code: number; reason: string }) => void;
        const closed = new Promise<{ code: number; reason: string }>((done) => {
          finish = done;
        });
        const unsubscribe = () => ws.close(1000);
        const timer = setTimeout(() => {
          reject(new Error("Realtime handshake timeout"));
          unsubscribe();
        }, 10000);
        ws.onopen = () =>
          ws.send(JSON.stringify({ table, token, status: true }));
        ws.onclose = (e) => {
          clearTimeout(timer);
          if (!ready) reject(new Error("Realtime closed (" + e.code + ")"));
          finish({ code: e.code, reason: e.reason });
        };
        ws.onmessage = (e) => {
          let event;
          try {
            event = JSON.parse(e.data);
          } catch {
            ws.close(4000, "Invalid JSON");
            return;
          }
          if (event?.type === "READY" && !ready) {
            clearTimeout(timer);
            ready = true;
            resolve({
              visible: event.visible,
              mode: event.mode,
              unsubscribe,
              closed,
            });
          } else if (ready && event?.type) {
            for (const listener of listeners) listener(event);
          }
        };
      });
    },
  };
  return stream;
}
