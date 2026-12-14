const quote = JSON.stringify;
export function fieldType(pg) {
  if (pg.endsWith("[]")) return "(" + fieldType(pg.slice(0, -2)) + " | null)[]";
  if (pg === "boolean") return "boolean";
  if (/^(integer|smallint|bigint|numeric|real|double precision)(\(|$)/.test(pg))
    return "number";
  if (
    /^(uuid|text|character varying|character|date|timestamp|time|interval|bytea|inet|cidr)(\(| |$)/.test(
      pg,
    )
  )
    return "string";
  return "unknown";
}
export function schemaTypes(tables) {
  return [
    "export type Tables = {",
    ...tables.map((table) =>
      [
        "  " + quote(table.name) + ": {",
        ...table.columns.map(
          (c) =>
            "    " +
            quote(c.name) +
            ": " +
            fieldType(c.type) +
            (c.nullable ? " | null" : ""),
        ),
        "  }",
      ].join("\n"),
    ),
    "}",
  ].join("\n");
}
export function example(table, origin, { order, direction, limit }, ts) {
  const name = quote(table.name);
  const env = table.app ? "SLB_API_KEY" : "SLB_ACCESS_TOKEN";
  const params = new URLSearchParams();
  if (order) params.set("order", order + "." + direction);
  params.set("limit", limit);
  const code = [
    'import { createClient } from "@superlightbase/sdk"',
    ...(ts ? ["", schemaTypes([table])] : []),
    "",
    "const token = process.env." + env,
    'if (!token) throw new Error("Missing ' + env + '")',
    "const slb = createClient(" +
      quote(origin) +
      (table.app ? ", token)" : ").asUser(token)"),
    "",
    "const rows = await slb",
    "  .from" + (ts ? "<Tables[" + name + "]>" : "") + "(" + name + ")",
    '  .select("*")',
    ...(order
      ? ["  .order(" + quote(order) + ", " + quote(direction) + ")"]
      : []),
    "  .limit(" + limit + ")",
    "",
    "console.log(rows)",
  ].join("\n");
  return { code, path: "/rest/v1/" + table.name + "?" + params };
}
