const nf = new Intl.NumberFormat('tr-TR');
const p2 = (n: number) => String(n).padStart(2, '0');

export const formatNumber = (v: unknown) => (typeof v === 'number' ? nf.format(v) : v == null ? '' : String(v));

export function formatDate(v: unknown): string {
  if (!v) return '';
  const d = new Date(String(v));
  if (isNaN(d.getTime())) return '';
  return `${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export function formatDateTime(v: unknown): string {
  if (!v) return '';
  const d = new Date(String(v));
  if (isNaN(d.getTime())) return '';
  return `${formatDate(v)} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
