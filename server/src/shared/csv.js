export function toCsv(rows, columns) {
  const header = columns.map((column) => column.key).join(',');
  const body = rows.map((row) => columns
    .map((column) => escapeCell(column.format ? column.format(row[column.key]) : row[column.key]))
    .join(','));
  return [header, ...body].join('\n');
}

// 文本单元格以公式触发字符开头时加单引号前缀，避免 Excel 打开导出文件时执行公式。
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

function escapeCell(value) {
  const raw = String(value ?? '');
  const text = typeof value === 'string' && FORMULA_PREFIX.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}
