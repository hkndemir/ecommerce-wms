import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X } from 'lucide-react';
import type { ColumnConfig, FilterValue, Option } from './types';
import { apiUrl, authHeaders } from './useGridData';

const TEXT_OPS: Option[] = [
  { value: 'contains', label: 'İçerir' }, { value: 'notContains', label: 'İçermez' }, { value: 'equals', label: 'Eşittir' },
  { value: 'startsWith', label: 'İle başlar' }, { value: 'endsWith', label: 'İle biter' },
  { value: 'empty', label: 'Boş' }, { value: 'notEmpty', label: 'Dolu' },
];
const NUM_OPS: Option[] = [
  { value: 'eq', label: '=' }, { value: 'ne', label: '≠' }, { value: 'gt', label: '>' }, { value: 'gte', label: '≥' },
  { value: 'lt', label: '<' }, { value: 'lte', label: '≤' }, { value: 'between', label: 'Arasında' },
  { value: 'empty', label: 'Boş' }, { value: 'notEmpty', label: 'Dolu' },
];
const DATE_OPS: Option[] = [
  { value: 'today', label: 'Bugün' }, { value: 'yesterday', label: 'Dün' }, { value: 'last7', label: 'Son 7 gün' },
  { value: 'last30', label: 'Son 30 gün' }, { value: 'thisMonth', label: 'Bu ay' }, { value: 'before', label: 'Önce' },
  { value: 'after', label: 'Sonra' }, { value: 'between', label: 'Arasında' }, { value: 'empty', label: 'Boş' }, { value: 'notEmpty', label: 'Dolu' },
];
const NO_VALUE = new Set(['empty', 'notEmpty', 'today', 'yesterday', 'last7', 'last30', 'thisMonth']);
const label = (opts: Option[], v: string) => opts.find((o) => o.value === v)?.label ?? v;

export interface FilterProps {
  col: ColumnConfig;
  value: FilterValue | undefined;
  onChange: (v: FilterValue | undefined) => void;
  authToken?: string;
}

const inputCls = 'h-6 w-full min-w-0 rounded-(--grid-control-radius) border border-(--grid-border) bg-(--grid-surface) px-1.5 text-xs text-(--grid-text) outline-none focus:border-(--grid-accent)';

const POPOVER_W = 224; // w-56
const VIEWPORT_PAD = 8;
const FOCUSABLE_SEL = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

function Popover({ trigger, children, active, compact }: { trigger: (open: boolean) => ReactNode; children: ReactNode; active?: boolean; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number }>({ left: VIEWPORT_PAD, top: 0, maxHeight: 320 });
  const triggerRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef(false);

  const updatePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const maxLeft = Math.max(VIEWPORT_PAD, vw - POPOVER_W - VIEWPORT_PAD);
    const left = Math.max(VIEWPORT_PAD, Math.min(rect.left, maxLeft));
    const top = Math.min(rect.bottom + 4, Math.max(VIEWPORT_PAD, vh - 160));
    const maxHeight = Math.max(160, vh - top - VIEWPORT_PAD);
    setPos({ left, top, maxHeight });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [open, updatePos]);

  // Move focus into the portaled dialog on open and restore it to the trigger button on keyboard close
  useEffect(() => {
    if (open) {
      const dialog = menuRef.current;
      if (dialog) {
        const first = dialog.querySelector<HTMLElement>(FOCUSABLE_SEL);
        (first ?? dialog).focus();
      }
      return;
    }
    if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      btnRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        restoreFocusRef.current = false;
        setOpen(false);
      }
    };
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        restoreFocusRef.current = true;
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);

  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !menuRef.current) return;
    const focusables = Array.from(menuRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SEL));
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === menuRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div ref={triggerRef} className={`relative min-w-0 ${compact ? 'w-5 shrink-0' : 'flex-1'}`}>
      <button ref={btnRef} type="button" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { restoreFocusRef.current = true; setOpen((o) => !o); }}
        className={`flex h-6 w-full items-center justify-between gap-1 rounded-(--grid-control-radius) border ${compact ? 'px-0.5' : 'px-1.5'} text-left text-xs text-(--grid-text) ${active ? 'border-(--grid-accent) bg-(--grid-filter-active)' : 'border-(--grid-border) bg-(--grid-surface)'}`}>
        {trigger(open)}
        <ChevronDown className="h-3 w-3 shrink-0 text-(--grid-text-muted)" />
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          role="dialog"
          tabIndex={-1}
          onKeyDown={handleDialogKeyDown}
          style={{ position: 'fixed', left: pos.left, top: pos.top, width: POPOVER_W, maxHeight: pos.maxHeight }}
          className="z-50 overflow-auto rounded-(--grid-radius) border border-(--grid-border) bg-(--grid-surface) p-2 text-xs text-(--grid-text) shadow-lg focus:outline-none"
        >
          {children}
        </div>,
        document.body,
      )}
    </div>
  );
}

/** Text and number filter: inline input (300 ms debounce) with operator selector popover. */
function TextNumberFilter({ col, value, onChange }: FilterProps) {
  const isNum = col.type === 'number';
  const ops = isNum ? NUM_OPS : TEXT_OPS;
  const defOp = isNum ? 'eq' : 'contains';
  const [op, setOp] = useState(value?.op ?? defOp);
  const [text, setText] = useState(value?.value ?? '');
  const [text2, setText2] = useState(value?.value2 ?? '');
  const mounted = useRef(false);

  // Reset local input state when cleared externally
  useEffect(() => { if (!value) { setText(''); setText2(''); setOp(defOp); } }, [value, defOp]);

  const emit = (o: string, x: string, y: string) => {
    if (NO_VALUE.has(o)) onChange({ op: o });
    else if (!x) onChange(undefined);
    else if (o === 'between') { if (y) onChange({ op: o, value: x, value2: y }); }
    else onChange({ op: o, value: x });
  };

  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    const t = setTimeout(() => emit(op, text, text2), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, text2]);

  const pickOp = (o: string) => { setOp(o); emit(o, text, text2); };

  return (
    <div className="flex w-full items-center gap-1">
      {NO_VALUE.has(op) ? (
        <span className="flex h-6 flex-1 items-center rounded border border-(--grid-accent) bg-(--grid-filter-active) px-1.5 text-xs">{label(ops, op)}</span>
      ) : (
        <input className={`${inputCls} ${value ? 'border-(--grid-accent) bg-(--grid-filter-active)' : ''}`}
          aria-label={`${col.header} filtre`} placeholder={isNum ? '#' : 'Ara'} inputMode={isNum ? 'decimal' : 'text'}
          value={text} onChange={(e) => setText(e.target.value)} />
      )}
      <Popover active={!!value} compact trigger={() => <span className="sr-only">{col.header} koşulu</span>}>
        <div className="mb-1 font-semibold text-slate-600">Koşul</div>
        <div className="flex flex-col">
          {ops.map((o) => (
            <button key={o.value} type="button" onClick={() => pickOp(o.value)}
              className={`rounded px-2 py-1 text-left hover:bg-slate-100 ${o.value === op ? 'bg-slate-100 font-semibold' : ''}`}>{o.label}</button>
          ))}
        </div>
        {op === 'between' && (
          <input className={`${inputCls} mt-2`} aria-label="Üst değer" placeholder="Üst değer" value={text2} onChange={(e) => setText2(e.target.value)} />
        )}
      </Popover>
    </div>
  );
}

const toLocalInput = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function DateFilter({ col, value, onChange }: FilterProps) {
  const [draftOp, setDraftOp] = useState<string | undefined>(value?.op);
  const [a, setA] = useState(() => toLocalInput(value?.value));
  const [b, setB] = useState(() => toLocalInput(value?.value2));
  const needsVal = draftOp === 'before' || draftOp === 'after' || draftOp === 'between';

  useEffect(() => {
    if (!value) { setDraftOp(undefined); setA(''); setB(''); }
    else { setDraftOp(value.op); setA(toLocalInput(value.value)); setB(toLocalInput(value.value2)); }
  }, [value]);

  const iso = (s: string) => {
    if (!s) return undefined;
    const d = new Date(s);
    return isNaN(d.getTime()) ? undefined : d.toISOString();
  };

  const commit = (o: string, x: string, y: string) => {
    if (o === 'between') {
      const ix = iso(x), iy = iso(y);
      if (ix && iy) onChange({ op: o, value: ix, value2: iy });
    } else {
      const ix = iso(x);
      if (ix) onChange({ op: o, value: ix });
    }
  };

  const pickOp = (o: string) => {
    setDraftOp(o);
    if (NO_VALUE.has(o)) {
      setA(''); setB('');
      onChange({ op: o });
    } else {
      // Do not send an incomplete filter before required date input(s) are filled
      commit(o, a, b);
    }
  };

  return (
    <Popover active={!!value} trigger={() => <span className="truncate">{value ? label(DATE_OPS, value.op) : 'Tümü'}</span>}>
      <div className="flex flex-col">
        <button type="button" className="rounded px-2 py-1 text-left hover:bg-slate-100" onClick={() => { setDraftOp(undefined); setA(''); setB(''); onChange(undefined); }}>Tümü</button>
        {DATE_OPS.map((o) => (
          <button key={o.value} type="button" className={`rounded px-2 py-1 text-left hover:bg-slate-100 ${draftOp === o.value ? 'bg-slate-100 font-semibold' : ''}`}
            onClick={() => pickOp(o.value)}>{o.label}</button>
        ))}
      </div>
      {needsVal && (
        <div className="mt-2 space-y-1">
          <input type="datetime-local" className={inputCls} aria-label={`${col.header} başlangıç`} value={a} onChange={(e) => { setA(e.target.value); commit(draftOp!, e.target.value, b); }} />
          {draftOp === 'between' && <input type="datetime-local" className={inputCls} aria-label={`${col.header} bitiş`} value={b} onChange={(e) => { setB(e.target.value); commit(draftOp!, a, e.target.value); }} />}
        </div>
      )}
    </Popover>
  );
}

function ListFilter({ col, value, onChange }: FilterProps) {
  const sel = new Set(value?.values ?? []);
  const exclude = value?.op === 'notIn';
  const emit = (vals: string[], ex: boolean) => onChange(vals.length ? { op: ex ? 'notIn' : 'in', values: vals } : undefined);
  const toggle = (v: string) => { const n = new Set(sel); n.has(v) ? n.delete(v) : n.add(v); emit([...n], exclude); };
  const summary = !value ? 'Tümü' : `${exclude ? 'Hariç: ' : ''}${sel.size} seçili`;
  return (
    <Popover active={!!value} trigger={() => <span className="truncate">{summary}</span>}>
      <label className="mb-1 flex items-center gap-1.5 font-medium text-slate-600">
        <input type="checkbox" checked={exclude} onChange={(e) => emit([...sel], e.target.checked)} /> Hariç tut
      </label>
      <div className="max-h-48 overflow-auto">
        {(col.options ?? []).map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 hover:bg-slate-100">
            <input type="checkbox" checked={sel.has(o.value)} onChange={() => toggle(o.value)} /> {o.label}
          </label>
        ))}
      </div>
    </Popover>
  );
}

function BoolFilter({ col, value, onChange }: FilterProps) {
  return (
    <select aria-label={`${col.header} filtre`} className={`${inputCls} ${value ? 'border-(--grid-accent) bg-(--grid-filter-active)' : ''}`}
      value={value?.op ?? 'all'} onChange={(e) => onChange(e.target.value === 'all' ? undefined : { op: e.target.value })}>
      <option value="all">Tümü</option><option value="yes">Evet</option><option value="no">Hayır</option>
    </select>
  );
}

/** Remote lookup filter: queries the server as the user types and caches selected display names. */
function LookupFilter({ col, value, onChange, authToken }: FilterProps) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<{ id: number; name: string }[]>([]);
  const names = useRef<Record<string, string>>({});
  const sel = new Set(value?.values ?? []);
  useEffect(() => {
    if (!col.lookup) return;
    const ac = new AbortController();
    const t = setTimeout(() => {
      fetch(`${apiUrl(col.lookup!.url)}?q=${encodeURIComponent(q)}`, {
        headers: authHeaders(authToken),
        signal: ac.signal,
      })
        .then((r) => (r.ok ? r.json() : []))
        .then((d) => { d.forEach((i: { id: number; name: string }) => (names.current[String(i.id)] = i.name)); setItems(d); })
        .catch(() => {});
    }, 300);
    return () => { clearTimeout(t); ac.abort(); };
  }, [q, col.lookup, authToken]);
  const toggle = (id: string) => {
    const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id);
    onChange(n.size ? { op: 'in', values: [...n] } : undefined);
  };
  const first = [...sel][0];
  const summary = !value ? 'Tümü' : sel.size === 1 ? (names.current[first] ?? '1 seçili') : `${sel.size} seçili`;
  return (
    <Popover active={!!value} trigger={() => <span className="truncate">{summary}</span>}>
      <input className={inputCls} aria-label={`${col.header} ara`} placeholder="Ara…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-1 max-h-48 overflow-auto">
        {items.map((i) => (
          <label key={i.id} className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 hover:bg-slate-100">
            <input type="checkbox" checked={sel.has(String(i.id))} onChange={() => toggle(String(i.id))} />
            <span className="truncate">{i.name}</span>
          </label>
        ))}
      </div>
    </Popover>
  );
}

export function ColumnFilter(props: FilterProps) {
  const { col, value, onChange } = props;
  let body: ReactNode;
  switch (col.type) {
    case 'text': case 'number': body = <TextNumberFilter {...props} />; break;
    case 'date': case 'datetime': body = <DateFilter {...props} />; break;
    case 'list': body = <ListFilter {...props} />; break;
    case 'bool': body = <BoolFilter {...props} />; break;
    case 'lookup': body = <LookupFilter {...props} />; break;
  }
  return (
    <div className="flex w-full items-center gap-0.5">
      {body}
      {value && (
        <button type="button" aria-label={`${col.header} filtresini temizle`} onClick={() => onChange(undefined)} className="shrink-0 rounded p-0.5 text-slate-500 hover:bg-slate-200">
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
