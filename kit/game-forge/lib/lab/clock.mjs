// 时间工具：允许测试通过 FORGE_NOW 固定时间，保证生成物可复现。
function pad(value, size = 2) {
  return String(value).padStart(size, '0');
}

function localIso(date) {
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hour = pad(date.getHours());
  const minute = pad(date.getMinutes());
  const second = pad(date.getSeconds());
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const offsetHour = pad(Math.floor(Math.abs(offsetMinutes) / 60));
  const offsetMinute = pad(Math.abs(offsetMinutes) % 60);
  return `${year}-${month}-${day}T${hour}:${minute}:${second}${sign}${offsetHour}:${offsetMinute}`;
}

export function nowIso() {
  const fixed = process.env.FORGE_NOW;
  if (fixed && !Number.isNaN(Date.parse(fixed))) return fixed;
  return localIso(new Date());
}

export function parseDateParts(iso = nowIso()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  if (!match) return null;
  return { year: match[1], month: match[2], day: match[3] };
}

export function dateStamp(iso = nowIso()) {
  const parts = parseDateParts(iso);
  return parts ? `${parts.year}${parts.month}${parts.day}` : '00000000';
}

export function dashDate(iso = nowIso()) {
  const parts = parseDateParts(iso);
  return parts ? `${parts.year}-${parts.month}-${parts.day}` : '0000-00-00';
}
