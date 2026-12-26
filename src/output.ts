export type Format = "table" | "csv" | "json";
type Row = Record<string, unknown>;
function csv(value: unknown) {
  const cell = String(value ?? "");
  const escape =
    typeof value === "string" &&
    (/^\s*[=+@-]/u.test(cell) || /^[\t\n\r]/.test(cell));
  return '"' + (escape ? "'" : "") + cell.replaceAll('"', '""') + '"';
}

export function formatRows(rows: Row[], format: Format = "table") {
  if (format === "json") return JSON.stringify(rows, null, 2);
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const data = [columns, ...rows.map((row) => columns.map((c) => row[c]))];
  if (format === "csv")
    return data.map((row) => row.map(csv).join(",")).join("\r\n");
  const cells = data.map((row) =>
    row.map((v) =>
      typeof v === "number" && !Number.isInteger(v)
        ? String(+v.toPrecision(6))
        : String(v ?? ""),
    ),
  );
  const widths = columns.map((c, i) =>
    cells.reduce((w, row) => Math.max(w, row[i].length), c.length),
  );
  return cells
    .map((row) =>
      row
        .map((v, i) => v.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
