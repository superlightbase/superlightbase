// Keep numeric column values exact for key filters and editing. Nested JSON
// fields keep their own types when rendered with JSON.stringify.
export function parseRows(text) {
  const rows = JSON.parse(text, (_, value, context) =>
    typeof value === "number" && context?.source && JSON.rawJSON
      ? JSON.rawJSON(context.source)
      : value,
  );
  if (JSON.isRawJSON) {
    for (const row of Array.isArray(rows) ? rows : rows.rows) {
      for (const [key, value] of Object.entries(row)) {
        if (JSON.isRawJSON(value)) row[key] = value.rawJSON;
      }
    }
  }
  return rows;
}

// A mutation must identify exactly one row, including every composite key field.
export function identity(columns, row) {
  const keys = columns.filter((c) => c.primary);
  if (!keys.length) return null;
  const params = new URLSearchParams();
  const labels = [];
  for (const { name, type } of keys) {
    const value = row[name];
    if (
      value == null ||
      typeof value === "object" ||
      (typeof value === "number" &&
        (!Number.isSafeInteger(value) ||
          !["integer", "smallint", "bigint"].includes(type))) ||
      /^jsonb?$/.test(type)
    )
      return null;
    params.set(name, "eq." + value);
    labels.push(name + " = " + JSON.stringify(value));
  }
  return { query: params.toString(), label: labels.join(" · ") };
}

export function editable(column, row) {
  if (column.generated || (row && column.primary)) return false;
  return (
    !row ||
    (!/^jsonb?$/.test(column.type) &&
      !column.type.endsWith("[]") &&
      (row[column.name] == null || typeof row[column.name] !== "object"))
  );
}

export function changes(columns, row, form) {
  const entries = [];
  for (const c of columns) {
    if (!editable(c, row)) continue;
    const value = form.get(c.name);
    if (value === undefined) continue;
    if (!row && value === "" && c.optional) continue;
    if (row) {
      const old = row[c.name];
      if (
        old === null ? value === null : value !== null && String(old) === value
      )
        continue;
    }
    entries.push([c.name, value]);
  }
  return Object.fromEntries(entries);
}
