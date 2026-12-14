export type JsonRequest = <R>(
  path: string,
  method?: string,
  data?: unknown,
) => Promise<R>;
export function identifier(name: string) {
  if (typeof name !== "string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(name))
    throw new TypeError("Invalid identifier");
  return name;
}
type Scalar = string | number | boolean;
function integer(n: number, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw new RangeError("Invalid page");
  return String(n);
}

export class Query<R> implements PromiseLike<R> {
  #run?: Promise<R>;
  #request: JsonRequest;
  constructor(
    request: JsonRequest,
    private path: string,
    private method: string,
    private body?: unknown,
    private params = new URLSearchParams(),
  ) {
    this.#request = request;
  }
  private param(key: string, value: string, replace = false) {
    const params = new URLSearchParams(this.params);
    if (replace) params.set(key, value);
    else params.append(key, value);
    return new Query<R>(
      this.#request,
      this.path,
      this.method,
      this.body,
      params,
    );
  }
  private filter(column: string, op: string, v: Scalar) {
    if (
      !["number", "string", "boolean"].includes(typeof v) ||
      (typeof v === "number" && !Number.isFinite(v))
    )
      throw new TypeError("Invalid filter");
    if (
      this.method === "GET" &&
      ["order", "include", "limit", "offset"].includes(column)
    )
      throw new TypeError("Reserved parameter");
    return this.param(identifier(column), op + "." + v);
  }
  eq(c: string, v: Scalar) {
    return this.filter(c, "eq", v);
  }
  neq(c: string, v: Scalar) {
    return this.filter(c, "neq", v);
  }
  gt(c: string, v: Scalar) {
    return this.filter(c, "gt", v);
  }
  gte(c: string, v: Scalar) {
    return this.filter(c, "gte", v);
  }
  lt(c: string, v: Scalar) {
    return this.filter(c, "lt", v);
  }
  lte(c: string, v: Scalar) {
    return this.filter(c, "lte", v);
  }
  like(c: string, v: string) {
    return this.filter(c, "like", v);
  }
  ilike(c: string, v: string) {
    return this.filter(c, "ilike", v);
  }
  isNull(c: string) {
    return this.filter(c, "is", "null");
  }
  notNull(c: string) {
    return this.filter(c, "not.is", "null");
  }
  private read(key: string, value: string) {
    if (this.method !== "GET") throw new TypeError("Read-only parameter");
    if (
      (key === "page.after" &&
        (this.params.has("offset") || this.params.has("order"))) ||
      (this.params.has("page.after") && (key === "offset" || key === "order"))
    )
      throw new TypeError("Cursor requires default primary key order");
    return this.param(key, value, true);
  }
  order(column: string, direction: "asc" | "desc" = "asc") {
    if (direction !== "asc" && direction !== "desc")
      throw new TypeError("Invalid order");
    return this.read(
      "order",
      [this.params.get("order"), identifier(column) + "." + direction]
        .filter(Boolean)
        .join(","),
    );
  }
  include(table: string) {
    return this.read("include", identifier(table));
  }
  limit(n: number) {
    return this.read("limit", integer(n, 1, 100));
  }
  after(key: Record<string, string | number | boolean>) {
    const entries = Object.entries(key);
    if (!entries.length || Array.isArray(key))
      throw new TypeError("Invalid cursor");
    const cursor = Object.fromEntries(
      entries.map(([col, value]) => {
        if (
          !["string", "number", "boolean"].includes(typeof value) ||
          (typeof value === "number" && !Number.isSafeInteger(value))
        )
          throw new TypeError("Use a string for decimal or large keys");
        return [identifier(col), String(value)];
      }),
    );
    return this.read("page.after", JSON.stringify(cursor));
  }
  offset(n: number) {
    return this.read("offset", integer(n));
  }
  async execute(): Promise<R> {
    if (
      this.method !== "GET" &&
      ![...this.params.values()].some((v) => v.startsWith("eq."))
    )
      throw new TypeError("Missing primary key equality filter");
    return (this.#run ??= this.#request<R>(
      this.path + (this.params.size ? "?" + this.params : ""),
      this.method,
      this.body,
    ));
  }
  then<A = R, B = never>(
    ok?: ((value: R) => A | PromiseLike<A>) | null,
    fail?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ) {
    return this.execute().then(ok, fail);
  }
}
export function table<T extends object>(request: JsonRequest, name: string) {
  const path = "/rest/v1/" + identifier(name);
  return {
    select(columns: "*" = "*") {
      if (columns !== "*") throw new TypeError("Only * is supported");
      return new Query<T[]>(request, path, "GET");
    },
    insert: (row: Partial<T>) => request<T>(path, "POST", row),
    update: (row: Partial<T>) => new Query<T>(request, path, "PATCH", row),
    delete: () => new Query<T>(request, path, "DELETE"),
  };
}
