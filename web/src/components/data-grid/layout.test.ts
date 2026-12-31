import { describe, expect, it } from 'vitest';
import { defaultLayout, mergeLayout, reorderColumns } from './layout';
import { formatDate, formatDateTime, formatNumber } from './format';
import type { GridConfig } from './types';

const sampleConfig: GridConfig = {
  screenKey: 'test',
  baseUrl: '/api/grids/test',
  defaultPageSize: 50,
  defaultSort: [{ id: 'a', dir: 'asc' }],
  columns: [
    { id: 'a', header: 'A', type: 'text' },
    { id: 'b', header: 'B', type: 'number' },
    { id: 'c', header: 'C', type: 'text', defaultVisible: false },
    { id: 'd', header: 'D', type: 'text' },
  ],
};

describe('mergeLayout', () => {
  it('appends newly added columns to the end and ignores removed columns', () => {
    const saved = {
      order: ['b', 'removed_col', 'a'],
      widths: { b: 180, removed_col: 90 },
      hidden: ['removed_col'],
      pinned: ['b', 'removed_col'],
      sort: [{ id: 'a', dir: 'desc' as const }, { id: 'removed_col', dir: 'asc' as const }],
      filters: { a: { op: 'contains', value: 'x' }, removed_col: { op: 'contains', value: 'y' } },
      pageSize: 25,
    };
    const merged = mergeLayout(saved, sampleConfig);
    expect(merged.order).toEqual(['b', 'a', 'c', 'd']);
    expect(merged.widths).toEqual({ b: 180 });
    expect(merged.hidden).toEqual(['c']);
    expect(merged.pinned).toEqual(['b']);
    expect(merged.sort).toEqual([{ id: 'a', dir: 'desc' }]);
    expect(merged.filters).toEqual({ a: { op: 'contains', value: 'x' } });
    expect(merged.pageSize).toBe(25);
  });

  it('falls back to default page size when saved pageSize is invalid', () => {
    const merged = mergeLayout({ pageSize: 500 }, sampleConfig);
    expect(merged.pageSize).toBe(50);
    expect(defaultLayout(sampleConfig).hidden).toEqual(['c']);
  });
});

describe('format', () => {
  it('formats Turkish numbers, short dates, and date-times', () => {
    expect(formatNumber(1248)).toBe('1.248');
    expect(formatDate('2026-12-09T11:02:00Z')).toMatch(/^\d{2}\.\d{2}\.\d{4}$/);
    expect(formatDateTime('2026-12-09T11:02:00Z')).toMatch(/^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/);
  });
});

describe('reorderColumns', () => {
  it('swaps with the right neighbor and supports dragging to the last or first slot', () => {
    expect(reorderColumns(['a', 'b', 'c', 'd'], 'a', 'b')).toEqual(['b', 'a', 'c', 'd']);
    expect(reorderColumns(['a', 'b', 'c', 'd'], 'a', 'd')).toEqual(['b', 'c', 'd', 'a']);
    expect(reorderColumns(['a', 'b', 'c', 'd'], 'd', 'c')).toEqual(['a', 'b', 'd', 'c']);
    expect(reorderColumns(['a', 'b', 'c', 'd'], 'd', 'a')).toEqual(['d', 'a', 'b', 'c']);
    expect(reorderColumns(['a', 'b', 'c', 'd'], 'b', 'b')).toEqual(['a', 'b', 'c', 'd']);
  });
});
