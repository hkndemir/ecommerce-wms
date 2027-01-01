import { useState, type ReactNode } from 'react';
import type { CellSpec, ColumnConfig, Row, Tone } from './types';
import { formatDate, formatDateTime, formatNumber } from './format';

const toneCls: Record<Tone, string> = {
  gray: 'bg-slate-100 text-slate-700 border-slate-300',
  blue: 'bg-blue-50 text-blue-700 border-blue-300',
  green: 'bg-emerald-50 text-emerald-700 border-emerald-300',
  amber: 'bg-amber-50 text-amber-800 border-amber-300',
  red: 'bg-rose-50 text-rose-700 border-rose-300',
  purple: 'bg-violet-50 text-violet-700 border-violet-300',
};

export function Badge({ text, tone = 'gray' }: { text: string; tone?: Tone }) {
  return (
    <span className={`inline-block max-w-full truncate rounded-full border px-2 py-px text-[11px] font-medium ${toneCls[tone]}`} title={text}>
      {text}
    </span>
  );
}

export function Progress({ pct, label }: { pct: number; label?: string }) {
  return (
    <div className="w-full" title={label}>
      <div className="h-1.5 w-full rounded bg-(--grid-border-subtle)" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-1.5 rounded bg-(--grid-accent)" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </div>
      {label && <div className="mt-0.5 truncate text-[10px] text-(--grid-text-muted)">{label}</div>}
    </div>
  );
}

function defaultSpec(col: ColumnConfig): CellSpec {
  switch (col.type) {
    case 'number': return { kind: 'number' };
    case 'date': return { kind: 'date' };
    case 'datetime': return { kind: 'datetime' };
    case 'bool': return { kind: 'bool' };
    default: return { kind: 'text' };
  }
}

export interface CellCtx {
  save: (row: Row, field: string, value: string) => Promise<void>;
  canEdit: (col: ColumnConfig) => boolean;
}

function Dropdown({ value, options, onChange, label, disabled }: { value: string; options: { value: string; label: string }[]; onChange: (v: string) => Promise<void>; label: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <select data-no-select aria-label={label} disabled={busy || disabled} value={value}
      className="h-6 w-full rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) text-xs text-inherit disabled:cursor-not-allowed disabled:opacity-65"
      onClick={(e) => e.stopPropagation()}
      onChange={async (e) => { setBusy(true); try { await onChange(e.target.value); } finally { setBusy(false); } }}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** Always renders data values as React text nodes (never innerHTML) to prevent XSS. */
export function renderCell(col: ColumnConfig, row: Row, ctx?: CellCtx): ReactNode {
  const value = row[col.displayField ?? col.id];
  const spec = col.cell ?? defaultSpec(col);
  const str = value == null ? '' : String(value);
  switch (spec.kind) {
    case 'text': return <span className="block truncate" title={str}>{str}</span>;
    case 'number': return <span className="block truncate">{formatNumber(value)}</span>;
    case 'date': { const s = formatDate(value); return <span className="block truncate" title={s}>{s}</span>; }
    case 'datetime': { const s = formatDateTime(value); return <span className="block truncate" title={s}>{s}</span>; }
    case 'bool': return <span aria-label={value ? 'Evet' : 'Hayır'}>{value ? '✓' : '–'}</span>;
    case 'link': {
      if (!str) return <span className="text-slate-400">–</span>;
      const href = spec.href?.(row);
      const cls = `block truncate text-(--grid-link) hover:underline ${spec.bold ? 'font-semibold underline' : ''}`;
      return href
        ? <a className={cls} href={href} title={str}>{str}</a>
        : <button type="button" className={`${cls} text-left`} title={str} onClick={(e) => { e.stopPropagation(); spec.onClick?.(row); }}>{str}</button>;
    }
    case 'badge': return str ? <Badge text={str} tone={spec.tones?.[str] ?? 'gray'} /> : null;
    case 'progress': {
      const label = spec.labelField ? String(row[spec.labelField] ?? '') : undefined;
      return <Progress pct={Number(value) || 0} label={label} />;
    }
    case 'twoLine': {
      const sub = spec.subValue ? (spec.subValue(row) ?? '') : (spec.subField ? String(row[spec.subField] ?? '') : '');
      return (
        <div className="leading-tight">
          {spec.onClick ? (
            <button type="button" className="block max-w-full truncate text-left font-semibold text-(--grid-link) underline" title={str}
              onClick={(e) => { e.stopPropagation(); spec.onClick?.(row); }}>{str}</button>
          ) : (
            <span className="block truncate font-semibold text-(--grid-link) underline" title={str}>{str}</span>
          )}
          {sub && <Badge text={sub} tone={spec.subTones?.[sub] ?? 'amber'} />}
        </div>
      );
    }
    case 'checkbox': {
      const editable = ctx ? ctx.canEdit(col) : true;
      return <input data-no-select type="checkbox" aria-label={col.header} disabled={!editable} checked={!!value}
        className="disabled:cursor-not-allowed disabled:opacity-60"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => { if (editable) void ctx?.save(row, col.id, String(e.target.checked)); }} />;
    }
    case 'dropdown': {
      const editable = ctx ? ctx.canEdit(col) : true;
      return <Dropdown label={col.header} value={str} options={spec.options} disabled={!editable}
        onChange={(v) => (editable && ctx ? ctx.save(row, col.id, v) : Promise.resolve())} />;
    }
    case 'button':
      return <button data-no-select type="button" className="rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) px-2 py-0.5 text-[11px] text-(--grid-text) hover:bg-(--grid-control-hover)"
        onClick={(e) => { e.stopPropagation(); spec.onClick(row); }}>{spec.label}</button>;
    case 'icon':
      return <button data-no-select type="button" aria-label={spec.label} title={spec.label} className="rounded-(--grid-control-radius) p-0.5 text-(--grid-text-secondary) hover:bg-(--grid-control-hover)"
        onClick={(e) => { e.stopPropagation(); spec.onClick?.(row); }}>{spec.icon}</button>;
    case 'custom': return spec.render({ row, value });
  }
}
