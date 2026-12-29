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
