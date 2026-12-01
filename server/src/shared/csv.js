export function toCsv(rows, columns) {
  const header = columns.map((column) => column.key).join(',');
  const body = rows.map((row) => columns
    .map((column) => escapeCell(row[column.key]))
    .join(','));
  return [header, ...body].join('\n');
}

function escapeCell(value) {
  const text = String(value ?? '');
  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}
