import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { MenuButton, MenuContext, MenuItem } from './types';

const styleCls = {
  primary: 'bg-[var(--grid-accent)] text-[var(--grid-accent-fg)] border-[var(--grid-accent)] hover:opacity-90',
  secondary: 'bg-[var(--grid-surface)] text-[var(--grid-text)] border-[var(--grid-border)] hover:bg-[var(--grid-control-hover)]',
  danger: 'bg-[var(--grid-danger)] text-[var(--grid-accent-fg)] border-[var(--grid-danger)] hover:opacity-90',
} as const;

function enabled(b: MenuButton, ctx: MenuContext, busy: boolean) {
  if (busy) return false;
  const rule = b.selection ?? 'atLeastOne';
  if (rule === 'one' && ctx.count !== 1) return false;
  if (rule === 'atLeastOne' && ctx.count < 1) return false;
  return b.isEnabled ? b.isEnabled(ctx) : true;
}
const allowed = (b: { permission?: string }, roles: string[]) => !b.permission || roles.includes(b.permission);

function Btn({ b, ctx, busy, roles, onRun, compact }: { b: MenuButton; ctx: MenuContext; busy: boolean; roles: string[]; onRun: (b: MenuButton) => void; compact?: boolean }) {
  if (!allowed(b, roles)) return null;
  const ok = enabled(b, ctx, busy);
  const cls = compact ? 'w-full justify-start border-transparent bg-[var(--grid-surface)] text-[var(--grid-text)] hover:bg-[var(--grid-control-hover)]' : styleCls[b.style ?? 'secondary'];
  return (
    <button type="button" disabled={!ok} onClick={() => onRun(b)}
      className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[var(--grid-control-radius)] border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${cls}`}>
      {b.icon}{b.label}
    </button>
  );
}

function Submenu({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  return (
    <div ref={ref} className="relative" onClick={() => setOpen(false)}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        className="inline-flex h-7 items-center gap-1.5 rounded-[var(--grid-control-radius)] border border-[var(--grid-border)] bg-[var(--grid-surface)] px-3 text-xs font-semibold text-[var(--grid-text)] hover:bg-[var(--grid-control-hover)]">
        {icon}{label}<ChevronDown className="h-3 w-3" />
      </button>
      {open && <div role="menu" className="absolute left-0 top-8 z-40 min-w-44 rounded-[var(--grid-radius)] border border-[var(--grid-border)] bg-[var(--grid-surface)] p-1 shadow-lg">{children}</div>}
    </div>
  );
}

export function GridMenu({ items, ctx, busy, roles, onRun }: { items: MenuItem[]; ctx: MenuContext; busy: boolean; roles: string[]; onRun: (b: MenuButton) => void }) {
  const render = (it: MenuItem, i: number, compact = false): ReactNode => {
    if (it.type === 'separator') return compact ? <hr key={i} className="my-1 border-[var(--grid-border-subtle)]" /> : <span key={i} className="mx-1 h-5 w-px bg-[var(--grid-border)]" aria-hidden />;
    if (it.type === 'submenu') {
      return <Submenu key={it.id} label={it.label} icon={it.icon}>{it.items.map((x, j) => render(x, j, true))}</Submenu>;
    }
    return <Btn key={it.id} b={it} ctx={ctx} busy={busy} roles={roles} onRun={onRun} compact={compact} />;
  };
  return <div role="toolbar" aria-label="İşlemler" className="flex flex-wrap items-center gap-2">{items.map((it, i) => render(it, i))}</div>;
}
