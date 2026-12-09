// SQLite CURRENT_TIMESTAMP 写的是不带时区的 UTC（"2026-12-09 06:30:00"），其余字段用 toISOString()。
const SQLITE_UTC_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/;

/** 校验 IANA 时区名，无效时抛错（启动时调用）。 */
export function assertTimeZone(timeZone) {
  new Intl.DateTimeFormat('en-US', { timeZone });
}

/** 库里的时间转成指定时区的「2026-12-09 14:30:00」；空值返回空串，解析不了原样返回。 */
export function formatZonedDateTime(value, timeZone) {
  if (!value) return '';
  const text = String(value);
  const date = new Date(SQLITE_UTC_PATTERN.test(text) ? `${text.replace(' ', 'T')}Z` : text);
  if (Number.isNaN(date.getTime())) return text;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}
