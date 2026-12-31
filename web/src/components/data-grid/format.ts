const nf = new Intl.NumberFormat('tr-TR');
const istanbulParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export const formatNumber = (v: unknown) => (typeof v === 'number' ? nf.format(v) : v == null ? '' : String(v));

function partsOf(v: unknown) {
  if (!v) return null;
  const d = new Date(String(v));
  if (isNaN(d.getTime())) return null;
  const map: Record<string, string> = {};
  for (const p of istanbulParts.formatToParts(d)) map[p.type] = p.value;
  return map;
}

export function formatDate(v: unknown): string {
  const p = partsOf(v);
  if (!p) return '';
  return `${p.day}.${p.month}.${p.year}`;
}

export function formatDateTime(v: unknown): string {
  const p = partsOf(v);
  if (!p) return '';
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}
