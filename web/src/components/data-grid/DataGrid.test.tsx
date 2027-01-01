import { Profiler } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DataGrid } from './DataGrid';
import type { GridConfig } from './types';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const testConfig: GridConfig = {
  screenKey: 'test-orders',
  title: 'Test Siparişler',
  itemLabel: 'sipariş',
  baseUrl: '/api/grids/orders',
  defaultPageSize: 50,
  columns: [
    { id: 'orderNo', header: 'Sipariş no', type: 'text', width: 120 },
    { id: 'customerName', header: 'Müşteri', type: 'text', width: 160 },
    { id: 'status', header: 'Durum', type: 'list', width: 110, options: [{ value: 'Bekliyor', label: 'Bekliyor' }] },
  ],
  menu: [
    { id: 'reserve', label: 'Stok Rezerve Et', permission: 'wms.operator', action: 'reserve' },
  ],
};

function mockGridFetch(rows: Record<string, unknown>[], total = 1248) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/layout')) return new Response(null, { status: 404 });
    if (url.endsWith('/query')) return new Response(JSON.stringify({ rows, page: 1, pageSize: 50 }), { status: 200 });
    if (url.endsWith('/count')) return new Response(JSON.stringify({ total }), { status: 200 });
    if (url.endsWith('/bulk/reserve')) return new Response(JSON.stringify({ selected: total, updated: total, failed: 0 }), { status: 200 });
    return new Response('{}', { status: 200 });
  });
}

describe('DataGrid component (E2E behavior, security, and render performance)', () => {
  it('renders untrusted HTML payloads as plain text (XSS protection)', async () => {
    const xss = '<img src=x onerror=alert(1)>';
    mockGridFetch([{ id: 1, orderNo: 'SO-1', customerName: xss, status: 'Bekliyor' }], 1);
    const { container } = render(<DataGrid config={testConfig} roles={['wms.operator']} />);
    await waitFor(() => expect(screen.getByText(xss)).toBeTruthy());
    expect(container.querySelector('img')).toBeNull();
  });

  it('selects current page first, offers select-all-matching, and supports single exclusion', async () => {
    const rows = [
      { id: 1, orderNo: 'SO-1', customerName: 'İstanbul A', status: 'Bekliyor' },
      { id: 2, orderNo: 'SO-2', customerName: 'Isparta B', status: 'Bekliyor' },
    ];
    mockGridFetch(rows, 1248);
    render(<DataGrid config={testConfig} roles={['wms.operator']} />);
    await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Bu sayfadaki tüm kayıtları seç'));
    expect(screen.getByTestId('sel-count').textContent).toContain('2');
    const selectAllBtn = await screen.findByText('Tümünü seç');
    fireEvent.click(selectAllBtn);
    expect(screen.getByTestId('sel-count').textContent).toContain('1.248');

    // Excluding 1 record after selecting all must decrement selection count to 1.247
    fireEvent.click(screen.getByLabelText('Satırı seç: SO-1'));
    expect(screen.getByTestId('sel-count').textContent).toContain('1.247');
  });

  it('opens the upload modal popup when the footer upload button is clicked', async () => {
    mockGridFetch([{ id: 1, orderNo: 'SO-1', customerName: 'İstanbul A', status: 'Bekliyor' }], 1);
    render(<DataGrid config={testConfig} roles={['wms.operator']} />);
    await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Veri yükle'));
    expect(await screen.findByRole('dialog', { name: 'Veri yükle' })).toBeTruthy();
  });

  it('reuses the same idempotencyKey across lost response and 401 retries, rotating only after 200 OK', async () => {
    const keys: string[] = [];
    let attempt = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/layout')) return new Response(null, { status: 404 });
      if (url.endsWith('/query')) return new Response(JSON.stringify({ rows: [{ id: 1, orderNo: 'SO-1', customerName: 'A', status: 'Bekliyor' }], page: 1, pageSize: 50 }), { status: 200 });
      if (url.endsWith('/count')) return new Response(JSON.stringify({ total: 1 }), { status: 200 });
      if (url.endsWith('/bulk/reserve')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        keys.push(body.idempotencyKey);
        attempt++;
        if (attempt === 1) throw new TypeError('Failed to fetch'); // Simulate lost response
        if (attempt === 2) return new Response(JSON.stringify({ error: 'Oturum gerekli' }), { status: 401 }); // 401 after uncertain attempt
        return new Response(JSON.stringify({ selected: 1, updated: 1, failed: 0 }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    render(<DataGrid config={testConfig} roles={['wms.operator']} />);
    await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Satırı seç: SO-1'));
    const btn = screen.getByRole('button', { name: 'Stok Rezerve Et' });

    // Attempt 1: network response drops
    fireEvent.click(btn);
    await waitFor(() => expect(keys.length).toBe(1));
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));

    // Attempt 2: server responds 401 -> MUST reuse key[0] AND NOT delete it
    fireEvent.click(btn);
    await waitFor(() => expect(keys.length).toBe(2));
    expect(keys[1]).toBe(keys[0]);
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));

    // Attempt 3: succeeds with 200 OK -> MUST STILL send key[0] so mutation is never applied twice
    fireEvent.click(btn);
    await waitFor(() => expect(keys.length).toBe(3));
    expect(keys[2]).toBe(keys[0]);
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));

    // Attempt 4: intentional new action after confirmed 200 OK -> MUST rotate to a fresh key
    fireEvent.click(btn);
    await waitFor(() => expect(keys.length).toBe(4));
    expect(keys[3]).not.toBe(keys[2]);
  });

  it('clears stale rows and shows a Turkish error alert when /query fails', async () => {
    let fail = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/layout')) return new Response(null, { status: 404 });
      if (url.endsWith('/query')) {
        if (fail) throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify({ rows: [{ id: 1, orderNo: 'SO-1', customerName: 'A', status: 'Bekliyor' }], page: 1, pageSize: 50 }), { status: 200 });
      }
      if (url.endsWith('/count')) return new Response(JSON.stringify({ total: 1 }), { status: 200 });
      return new Response('{}', { status: 200 });
    });

    render(<DataGrid config={testConfig} roles={['wms.operator']} />);
    await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());

    fail = true;
    fireEvent.click(screen.getByLabelText('Yenile'));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Sunucuya bağlanılamadı');
    expect(alert.textContent).not.toContain('Failed to fetch');
    expect(screen.queryByText('SO-1')).toBeNull();
  });

  it('does not send a /query request for DateFilter before/after/between until date values are entered', async () => {
    const queryBodies: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/layout')) return new Response(null, { status: 404 });
      if (url.endsWith('/query')) {
        queryBodies.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ rows: [], page: 1, pageSize: 50 }), { status: 200 });
      }
      if (url.endsWith('/count')) return new Response(JSON.stringify({ total: 0 }), { status: 200 });
      return new Response('{}', { status: 200 });
    });

    const dateConfig: GridConfig = {
      ...testConfig,
      columns: [
        { id: 'orderNo', header: 'Sipariş no', type: 'text', width: 120 },
        { id: 'orderDate', header: 'Sipariş tarihi', type: 'datetime', width: 140 },
      ],
    };

    render(<DataGrid config={dateConfig} />);
    await waitFor(() => expect(queryBodies.length).toBe(1));

    // Open date filter popover and select "Önce" without entering a date -> no new request
    fireEvent.click(screen.getByRole('button', { name: 'Tümü' }));
    fireEvent.click(screen.getByRole('button', { name: 'Önce' }));
    expect(screen.getByLabelText('Sipariş tarihi başlangıç')).toBeTruthy();
    expect(queryBodies.length).toBe(1);

    // Switch to "Arasında" and fill only start date -> still no new request
    fireEvent.click(screen.getByRole('button', { name: 'Arasında' }));
    fireEvent.change(screen.getByLabelText('Sipariş tarihi başlangıç'), { target: { value: '2026-12-01T10:00' } });
    expect(queryBodies.length).toBe(1);

    // Fill end date -> now exactly 1 new /query request with both value and value2
    fireEvent.change(screen.getByLabelText('Sipariş tarihi bitiş'), { target: { value: '2026-12-10T10:00' } });
    await waitFor(() => expect(queryBodies.length).toBe(2));
    const sent = queryBodies[1] as { filters: Array<{ field: string; op: string; value?: string; value2?: string }> };
    expect(sent.filters).toHaveLength(1);
    expect(sent.filters[0].op).toBe('between');
    expect(sent.filters[0].value).toBeTruthy();
    expect(sent.filters[0].value2).toBeTruthy();
  });

  it('sends form values in bulk action requests and passes cross-page selection and filters to isEnabled and run', async () => {
    const bulkPayloads: Record<string, unknown>[] = [];
    const seenEnabledCtx: Array<{ count: number; selectedIds: number[]; tab: string }> = [];
    let runCtx: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/layout')) return new Response(null, { status: 404 });
      if (url.endsWith('/query')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        const page = body.page ?? 1;
        const rows = page === 1
          ? [{ id: 101, orderNo: 'SO-101', customerName: 'A', status: 'Bekliyor' }]
          : [{ id: 202, orderNo: 'SO-202', customerName: 'B', status: 'Bekliyor' }];
        return new Response(JSON.stringify({ rows, page, pageSize: 50 }), { status: 200 });
      }
      if (url.endsWith('/count')) return new Response(JSON.stringify({ total: 100 }), { status: 200 });
      if (url.endsWith('/bulk/set-priority')) {
        bulkPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ selected: 1, updated: 1, failed: 0 }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    const formConfig: GridConfig = {
      ...testConfig,
      tabs: [{ key: 'all', label: 'Tümü' }, { key: 'pending', label: 'Bekleyen' }],
      menu: [
        {
          id: 'set-priority',
          label: 'Öncelik değiştir',
          permission: 'wms.operator',
          action: 'set-priority',
          form: ({ ctx, submit, cancel }) => (
            <div>
              <span data-testid="form-count">{ctx.count}</span>
              <button type="button" onClick={() => submit({ priority: 'Yüksek', note: 'Acil' })}>Formu gönder</button>
              <button type="button" onClick={cancel}>İptal</button>
            </div>
          ),
        },
        {
          id: 'custom-run',
          label: 'Özel işlem',
          isEnabled: (ctx) => {
            seenEnabledCtx.push({ count: ctx.count, selectedIds: ctx.selectedIds, tab: ctx.query.tab });
            return ctx.selectedIds.includes(101);
          },
          run: async (ctx) => { runCtx = ctx as unknown as Record<string, unknown>; },
        },
      ],
    };

    render(<DataGrid config={formConfig} roles={['wms.operator']} />);
    await waitFor(() => expect(screen.getByText('SO-101')).toBeTruthy());

    // Select row 101 on page 1, then move to page 2 (row 101 is no longer on the visible page)
    fireEvent.click(screen.getByLabelText('Satırı seç: SO-101'));
    fireEvent.click(screen.getByLabelText('Sonraki sayfa'));
    await waitFor(() => expect(screen.getByText('SO-202')).toBeTruthy());

    // isEnabled still sees row 101 via selectedIds across pages, so custom-run stays enabled
    const customBtn = screen.getByRole('button', { name: 'Özel işlem' }) as HTMLButtonElement;
    expect(customBtn.disabled).toBe(false);
    expect(seenEnabledCtx.some((c) => c.count === 1 && c.selectedIds.includes(101))).toBe(true);

    // Clicking custom-run receives full cross-page selection and active query
    fireEvent.click(customBtn);
    await waitFor(() => expect(runCtx).not.toBeNull());
    expect(runCtx!.selectedIds).toEqual([101]);
    expect((runCtx!.selection as { mode: string; ids: number[] })).toEqual({ mode: 'ids', ids: [101] });
    expect((runCtx!.query as { page: number }).page).toBe(2);

    // Form-based bulk action sends form values in POST /bulk/set-priority
    fireEvent.click(screen.getByRole('button', { name: 'Öncelik değiştir' }));
    expect(screen.getByTestId('form-count').textContent).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'Formu gönder' }));

    await waitFor(() => expect(bulkPayloads.length).toBe(1));
    expect(bulkPayloads[0].values).toEqual({ priority: 'Yüksek', note: 'Acil' });
    expect(bulkPayloads[0].selection).toEqual({ mode: 'ids', ids: [101] });
    expect(bulkPayloads[0].idempotencyKey).toBeTruthy();
  });

  it('portals filter popovers into document.body and clamps them inside viewport edges', async () => {
    mockGridFetch([{ id: 1, orderNo: 'SO-1', customerName: 'A', status: 'Bekliyor' }], 1);
    render(<DataGrid config={testConfig} />);
    await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());

    // Open the first column's operator popover (where right-0 used to clip on the left)
    const triggerBtn = screen.getByRole('button', { name: 'Sipariş no koşulu' });
    fireEvent.click(triggerBtn);

    const dialog = screen.getByRole('dialog');
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.style.position).toBe('fixed');
    expect(parseFloat(dialog.style.left)).toBeGreaterThanOrEqual(8);
    expect(screen.getByRole('button', { name: 'İçerir' })).toBeTruthy();

    // Focus must move inside the portaled dialog on open, and return to the trigger button on Escape
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(triggerBtn);
  });

  it('resets Shift-click range anchor across page changes while preserving same-page range selection', async () => {
    const makeRows = (offset: number) =>
      Array.from({ length: 10 }, (_, i) => ({
        id: offset + i + 1,
        orderNo: `SO-${offset + i + 1}`,
        customerName: `Müşteri ${offset + i + 1}`,
        status: 'Bekliyor',
      }));

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/layout')) return new Response(null, { status: 404 });
      if (url.endsWith('/query')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        const page = body.page ?? 1;
        return new Response(JSON.stringify({ rows: makeRows((page - 1) * 10), page, pageSize: 10 }), { status: 200 });
      }
      if (url.endsWith('/count')) return new Response(JSON.stringify({ total: 20 }), { status: 200 });
      return new Response('{}', { status: 200 });
    });

    render(<DataGrid config={{ ...testConfig, defaultPageSize: 10 }} />);
    await waitFor(() => expect(screen.getByText('SO-6')).toBeTruthy());

    // Click row 6 on page 1
    fireEvent.click(screen.getByLabelText('Satırı seç: SO-6'));
    expect(screen.getByTestId('sel-count').textContent).toContain('1');

    // Navigate to page 2
    fireEvent.click(screen.getByLabelText('Sonraki sayfa'));
    await waitFor(() => expect(screen.getByText('SO-20')).toBeTruthy());

    // Shift+click row 10 on page 2 (SO-20) -> must select ONLY SO-20 (total 2), NOT rows 6..10
    fireEvent.click(screen.getByLabelText('Satırı seç: SO-20'), { shiftKey: true });
    expect(screen.getByTestId('sel-count').textContent).toContain('2');
    expect((screen.getByLabelText('Satırı seç: SO-16') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText('Satırı seç: SO-20') as HTMLInputElement).checked).toBe(true);

    // Same-page Shift+click from SO-20 back to SO-18 -> selects SO-18, SO-19, SO-20 (+2 new = total 4)
    fireEvent.click(screen.getByLabelText('Satırı seç: SO-18'), { shiftKey: true });
    expect(screen.getByTestId('sel-count').textContent).toContain('4');
    expect((screen.getByLabelText('Satırı seç: SO-19') as HTMLInputElement).checked).toBe(true);
  });

  it('works on non-HTTPS origins where crypto.randomUUID is unavailable', async () => {
    const origCrypto = globalThis.crypto;
    // Simulate plain HTTP IP origin: crypto.getRandomValues exists, crypto.randomUUID is undefined
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { getRandomValues: origCrypto.getRandomValues.bind(origCrypto) },
    });
    try {
      const sentKeys: string[] = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.endsWith('/layout')) return new Response(null, { status: 404 });
        if (url.endsWith('/query')) return new Response(JSON.stringify({ rows: [{ id: 1, orderNo: 'SO-1', customerName: 'A', status: 'Bekliyor' }], page: 1, pageSize: 50 }), { status: 200 });
        if (url.endsWith('/count')) return new Response(JSON.stringify({ total: 1 }), { status: 200 });
        if (url.endsWith('/bulk/reserve')) {
          sentKeys.push(JSON.parse(String(init?.body ?? '{}')).idempotencyKey);
          return new Response(JSON.stringify({ selected: 1, updated: 1, failed: 0 }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      });

      render(<DataGrid config={testConfig} roles={['wms.operator']} />);
      await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());

      fireEvent.click(screen.getByLabelText('Satırı seç: SO-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Stok Rezerve Et' }));

      await waitFor(() => expect(sentKeys.length).toBe(1));
      expect(sentKeys[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      Object.defineProperty(globalThis, 'crypto', { configurable: true, value: origCrypto });
    }
  });

  it('sends Authorization Bearer token instead of client-spoofable X-Roles or X-User headers', async () => {
    const seenHeaders: Record<string, string>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      if (url.endsWith('/layout')) return new Response(null, { status: 404 });
      if (url.endsWith('/query')) return new Response(JSON.stringify({ rows: [{ id: 1, orderNo: 'SO-1', customerName: 'A', status: 'Bekliyor' }], page: 1, pageSize: 50 }), { status: 200 });
      if (url.endsWith('/count')) return new Response(JSON.stringify({ total: 1 }), { status: 200 });
      if (url.endsWith('/bulk/reserve')) return new Response(JSON.stringify({ selected: 1, updated: 1, failed: 0 }), { status: 200 });
      return new Response('{}', { status: 200 });
    });

    render(<DataGrid config={testConfig} authToken="signed-jwt-token" roles={['wms.operator']} />);
    await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Satırı seç: SO-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Stok Rezerve Et' }));
    await waitFor(() => expect(seenHeaders.length).toBeGreaterThanOrEqual(4));

    for (const h of seenHeaders) {
      expect(h.Authorization).toBe('Bearer signed-jwt-token');
      expect(h['X-Roles']).toBeUndefined();
      expect(h['X-User']).toBeUndefined();
    }
  });

  it('reorders columns via drag-and-drop onto right neighbor and onto the last column', async () => {
    mockGridFetch([{ id: 1, orderNo: 'SO-1', customerName: 'A', status: 'Bekliyor' }], 1);
    const { container } = render(<DataGrid config={testConfig} />);
    await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());

    const dataHeaders = () =>
      Array.from(container.querySelectorAll('thead tr:first-child th[scope="col"]')).slice(1);
    const headerTexts = () => dataHeaders().map((th) => th.textContent?.trim());
    expect(headerTexts()).toEqual(['Sipariş no', 'Müşteri', 'Durum']);

    // Drag first column onto its right neighbor -> swaps positions
    const ths1 = dataHeaders();
    fireEvent.dragStart(ths1[0]);
    fireEvent.dragOver(ths1[1]);
    fireEvent.drop(ths1[1]);
    expect(headerTexts()).toEqual(['Müşteri', 'Sipariş no', 'Durum']);

    // Drag first column ("Müşteri") onto last column ("Durum") -> moves to the very last slot
    const ths2 = dataHeaders();
    fireEvent.dragStart(ths2[0]);
    fireEvent.dragOver(ths2[2]);
    fireEvent.drop(ths2[2]);
    expect(headerTexts()).toEqual(['Sipariş no', 'Durum', 'Müşteri']);
  });

  it('clamps page back and never shows "0–20 / 0 kayıt" when total shrinks after a bulk action', async () => {
    let totalNow = 30;
    const requestedPages: number[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/layout')) return new Response(null, { status: 404 });
      if (url.endsWith('/count')) return new Response(JSON.stringify({ total: totalNow }), { status: 200 });
      if (url.endsWith('/query')) {
        const page = JSON.parse(String(init?.body ?? '{}')).page ?? 1;
        requestedPages.push(page);
        const rows = totalNow === 0 || (page - 1) * 10 >= totalNow
          ? []
          : [{ id: page * 10, orderNo: `SO-${page * 10}`, customerName: 'A', status: 'Bekliyor' }];
        return new Response(JSON.stringify({ rows, page, pageSize: 10 }), { status: 200 });
      }
      if (url.endsWith('/bulk/reserve')) {
        totalNow = 0; // All records moved out of current filtered slice
        return new Response(JSON.stringify({ selected: 30, updated: 30, failed: 0 }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    render(<DataGrid config={{ ...testConfig, defaultPageSize: 10 }} roles={['wms.operator']} />);
    await waitFor(() => expect(screen.getByText('SO-10')).toBeTruthy());

    // Jump to page 3 (last page)
    fireEvent.click(screen.getByLabelText('Son sayfa'));
    await waitFor(() => expect(screen.getByText('SO-30')).toBeTruthy());
    expect((screen.getByLabelText('Sayfa numarası') as HTMLInputElement).value).toBe('3');

    // Select row and trigger bulk action that drops total from 30 -> 0
    fireEvent.click(screen.getByLabelText('Satırı seç: SO-30'));
    fireEvent.click(screen.getByRole('button', { name: 'Stok Rezerve Et' }));

    await waitFor(() => expect((screen.getByLabelText('Sayfa numarası') as HTMLInputElement).value).toBe('1'));
    expect(screen.getByText('0–0 / 0 kayıt')).toBeTruthy();
    expect(screen.queryByText('0–20 / 0 kayıt')).toBeNull();
  });

  it('supports WAI-ARIA arrow-key, Home/End, and Space keyboard navigation across grid cells', async () => {
    const rows = [
      { id: 1, orderNo: 'SO-1', customerName: 'İstanbul A', status: 'Bekliyor' },
      { id: 2, orderNo: 'SO-2', customerName: 'Ankara B', status: 'İşlemde' },
    ];
    mockGridFetch(rows, 2);
    const { container } = render(<DataGrid config={testConfig} />);
    await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());

    const cell = (r: number, c: number) =>
      container.querySelector<HTMLTableCellElement>(`tbody td[data-r="${r}"][data-c="${c}"]`)!;

    // Start at (0, 0), move right -> (0, 1), down -> (1, 1), End -> (1, 3), Home -> (1, 0), Space -> selects row 2
    cell(0, 0).focus();
    expect(document.activeElement).toBe(cell(0, 0));

    fireEvent.keyDown(cell(0, 0), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(cell(0, 1));

    fireEvent.keyDown(cell(0, 1), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cell(1, 1));

    fireEvent.keyDown(cell(1, 1), { key: 'End' });
    expect(document.activeElement).toBe(cell(1, 3));

    fireEvent.keyDown(cell(1, 3), { key: 'Home' });
    expect(document.activeElement).toBe(cell(1, 0));

    fireEvent.keyDown(cell(1, 0), { key: ' ' });
    expect((screen.getByLabelText('Satırı seç: SO-2') as HTMLInputElement).checked).toBe(true);
  });

  it('disables inline dropdown/checkbox for viewers and keeps emphasis color via text-inherit', async () => {
    const editConfig: GridConfig = {
      screenKey: 'edit-test',
      baseUrl: '/api/grids/orders',
      editPermission: 'wms.operator',
      columns: [
        {
          id: 'priority', header: 'Öncelik', type: 'list', width: 110,
          cell: { kind: 'dropdown', options: [{ value: 'Yüksek', label: 'Yüksek' }, { value: 'Normal', label: 'Normal' }] },
          emphasis: (r) => (r.priority === 'Yüksek' ? 'danger' : undefined),
        },
        { id: 'isGift', header: 'Hediye', type: 'bool', width: 80, cell: { kind: 'checkbox' } },
      ],
    };
    mockGridFetch([{ id: 1, priority: 'Yüksek', isGift: true }], 1);

    const { rerender } = render(<DataGrid config={editConfig} roles={['wms.viewer']} />);
    const select = (await screen.findByLabelText('Öncelik')) as HTMLSelectElement;
    const chk = screen.getByLabelText('Hediye') as HTMLInputElement;
    expect(select.disabled).toBe(true);
    expect(chk.disabled).toBe(true);
    expect(select.className).toContain('text-inherit');
    expect(select.closest('td')?.className).toContain('text-(--grid-danger-text)');

    // Operator role enables both controls
    rerender(<DataGrid config={editConfig} roles={['wms.viewer', 'wms.operator']} />);
    expect((screen.getByLabelText('Öncelik') as HTMLSelectElement).disabled).toBe(false);
    expect((screen.getByLabelText('Hediye') as HTMLInputElement).disabled).toBe(false);
  });

  it('supports configurable row detail expansion with multi-open, abort-on-collapse, isolated retry, keyboard, and auto-collapse', async () => {
    const rows = [
      { id: 1, orderNo: 'SO-1', customerName: 'İstanbul A', status: 'Bekliyor' },
      { id: 2, orderNo: 'SO-2', customerName: 'Ankara B', status: 'İşlemde' },
      { id: 3, orderNo: 'SO-3', customerName: 'İzmir C', status: 'Bekliyor' },
    ];
    let row2Attempts = 0;
    let row3Aborted = false;
    const detailHeaders: Record<string, string>[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/layout')) return Promise.resolve(new Response(null, { status: 404 }));
      if (url.endsWith('/query')) return Promise.resolve(new Response(JSON.stringify({ rows, page: 1, pageSize: 50 }), { status: 200 }));
      if (url.endsWith('/count')) return Promise.resolve(new Response(JSON.stringify({ total: 3 }), { status: 200 }));
      if (url.endsWith('/orders/1/detail')) {
        detailHeaders.push((init?.headers ?? {}) as Record<string, string>);
        return Promise.resolve(new Response(JSON.stringify({ items: [{ sku: 'ELK-1', name: 'Kulaklık', qty: 2 }] }), { status: 200 }));
      }
      if (url.endsWith('/orders/2/detail')) {
        row2Attempts++;
        if (row2Attempts === 1) return Promise.resolve(new Response(JSON.stringify({ error: 'Detay servisi geçici hata' }), { status: 500 }));
        return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
      }
      if (url.endsWith('/orders/3/detail')) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            row3Aborted = true;
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        });
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });

    // Screen WITHOUT detail config has zero expand buttons
    const { unmount } = render(<DataGrid config={testConfig} authToken="tok-1" />);
    await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());
    expect(screen.queryByLabelText(/Detayı aç/)).toBeNull();
    unmount();

    // Screen WITH detail config
    const detailConfig: GridConfig = {
      ...testConfig,
      detail: {
        url: (r) => `/api/grids/orders/${r.id}/detail`,
        isEmpty: (d) => !(d as { items?: unknown[] })?.items?.length,
        emptyText: 'Detay satırı yok.',
        render: ({ data }) => (
          <div>{(data as { items: { sku: string; name: string; qty: number }[] }).items.map((x) => `${x.sku}:${x.name}x${x.qty}`).join(',')}</div>
        ),
      },
    };

    const { container } = render(<DataGrid config={detailConfig} authToken="tok-1" roles={['wms.viewer']} />);
    await waitFor(() => expect(screen.getByText('SO-1')).toBeTruthy());

    // Expand row 1: loads via separate request with Bearer token, does NOT select row 1
    fireEvent.click(screen.getByLabelText('Detayı aç: SO-1'));
    expect(await screen.findByText('ELK-1:Kulaklıkx2')).toBeTruthy();
    expect(detailHeaders[0]?.Authorization).toBe('Bearer tok-1');
    expect(screen.getByTestId('sel-count').textContent).toContain('Seçim yok');
    expect(screen.getByLabelText('Detayı kapat: SO-1').getAttribute('aria-expanded')).toBe('true');

    // Expand row 2 simultaneously -> row 2 shows isolated error while row 1 stays open
    fireEvent.click(screen.getByLabelText('Detayı aç: SO-2'));
    expect(await screen.findByText('Detay servisi geçici hata')).toBeTruthy();
    expect(screen.getByText('ELK-1:Kulaklıkx2')).toBeTruthy();

    // Clicking "Tekrar dene" inside row 2 retries and displays empty state
    fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    expect(await screen.findByText('Detay satırı yok.')).toBeTruthy();

    // Expand row 3 (slow) and immediately collapse -> aborts in-flight fetch
    fireEvent.click(screen.getByLabelText('Detayı aç: SO-3'));
    expect(screen.getByText('Detay yükleniyor…')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Detayı kapat: SO-3'));
    expect(row3Aborted).toBe(true);

    // Arrow-key navigation between row 0 and row 1 still works while row 0 is expanded
    const cell = (r: number, c: number) =>
      container.querySelector<HTMLTableCellElement>(`tbody td[data-r="${r}"][data-c="${c}"]`)!;
    cell(0, 1).focus();
    fireEvent.keyDown(cell(0, 1), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cell(1, 1));
    // Pressing Space on expand cell collapses row 2 without selecting it
    fireEvent.keyDown(cell(1, 1), { key: ' ' });
    expect(screen.queryByTestId('detail-row-2')).toBeNull();
    expect(screen.getByTestId('sel-count').textContent).toContain('Seçim yok');

    // Refreshing the grid collapses all remaining open detail rows
    fireEvent.click(screen.getByLabelText('Yenile'));
    await waitFor(() => expect(screen.queryByTestId('detail-row-1')).toBeNull());
  });

  it('renders 100 rows x 20 columns within the <= 250 ms budget', async () => {
    const cols = Array.from({ length: 20 }, (_, i) => ({
      id: `c${i}`,
      header: `Kolon ${i + 1}`,
      type: 'text' as const,
      width: 110,
    }));
    const rows = Array.from({ length: 100 }, (_, r) => {
      const o: Record<string, unknown> = { id: r + 1 };
      for (let c = 0; c < 20; c++) o[`c${c}`] = `Değer ${r}-${c}`;
      return o;
    });
    mockGridFetch(rows, 1_000_000);
    const bigConfig: GridConfig = { screenKey: 'bench', baseUrl: '/api/grids/bench', defaultPageSize: 100, columns: cols };

    let maxCommitMs = 0;
    let totalRenderMs = 0;
    render(
      <Profiler
        id="grid-100x20"
        onRender={(_id, _phase, actualDuration) => {
          totalRenderMs += actualDuration;
          if (actualDuration > maxCommitMs) maxCommitMs = actualDuration;
        }}
      >
        <DataGrid config={bigConfig} />
      </Profiler>,
    );
    await waitFor(() => expect(screen.getByText('Değer 99-19')).toBeTruthy());
    console.log(`[BENCH] 100x20 React render — peak commit: ${maxCommitMs.toFixed(1)} ms, cumulative: ${totalRenderMs.toFixed(1)} ms`);
    expect(maxCommitMs).toBeLessThan(250);
  });
});
