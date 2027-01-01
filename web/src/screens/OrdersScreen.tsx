import { useState } from 'react';
import { Flag, Lock, ListChecks, XCircle } from 'lucide-react';
import { DataGrid } from '../components/data-grid/DataGrid';
import { formatDateTime, formatNumber } from '../components/data-grid/format';
import type { GridConfig, MenuContext, Tone } from '../components/data-grid/types';

interface OrderDetailItem {
  sku: string;
  productName: string;
  quantity: number;
}

interface OrderDetailPayload {
  orderId: number;
  orderNo: string;
  lineCount: number;
  totalQuantity: number;
  items: OrderDetailItem[];
}

function OrderDetailView({ data }: { data: OrderDetailPayload }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-(--grid-text)">
          Sipariş satırları — {data.orderNo}
        </span>
        <span className="text-(--grid-text-muted)">
          {formatNumber(data.items.length)} satır · Toplam {formatNumber(data.totalQuantity)} adet
        </span>
      </div>
      <table className="w-full max-w-2xl border-collapse rounded border border-(--grid-border-subtle) bg-(--grid-surface) text-xs">
        <thead>
          <tr className="border-b border-(--grid-border-subtle) bg-(--grid-header-bg) text-left text-(--grid-text-secondary)">
            <th className="px-2.5 py-1 font-semibold">SKU</th>
            <th className="px-2.5 py-1 font-semibold">Ürün adı</th>
            <th className="px-2.5 py-1 text-right font-semibold">Adet</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((it) => (
            <tr key={it.sku} className="border-b border-(--grid-row-border) last:border-b-0">
              <td className="px-2.5 py-1 font-mono text-(--grid-text-secondary)">{it.sku}</td>
              <td className="px-2.5 py-1 text-(--grid-text)">{it.productName}</td>
              <td className="px-2.5 py-1 text-right tabular-nums font-medium">{formatNumber(it.quantity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PriorityBulkForm({ ctx, submit, cancel }: { ctx: MenuContext; submit: (v: { priority: string; note: string }) => void; cancel: () => void }) {
  const [priority, setPriority] = useState('Yüksek');
  const [note, setNote] = useState('');
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit({ priority, note: note.trim() }); }}>
      <p className="text-xs text-slate-600">Seçili {formatNumber(ctx.count)} siparişin önceliği güncellenecek (sevk edilen ve iptal edilenler hariç).</p>
      <label className="block text-xs font-medium text-slate-700">
        Yeni öncelik
        <select value={priority} onChange={(e) => setPriority(e.target.value)}
          className="mt-1 h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs">
          <option value="Yüksek">Yüksek</option>
          <option value="Normal">Normal</option>
          <option value="Düşük">Düşük</option>
        </select>
      </label>
      <label className="block text-xs font-medium text-slate-700">
        Not (isteğe bağlı)
        <input type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Örn. Acil kargo çıkışı"
          className="mt-1 h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs" />
      </label>
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={cancel} className="rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-100">Vazgeç</button>
        <button type="submit" className="rounded bg-(--grid-accent) px-3 py-1 text-xs font-semibold text-white">Uygula</button>
      </div>
    </form>
  );
}

const statusTones: Record<string, Tone> = {
  'Bekliyor': 'gray', 'Tahsis edildi': 'blue', 'İşlemde': 'purple', 'Stok yetersiz': 'red', 'Paketlendi': 'green',
  'Sevke hazır': 'green', 'Yüklendi': 'green', 'Sevk edildi': 'blue', 'İptal': 'gray',
};
const opt = (...v: string[]) => v.map((x) => ({ value: x, label: x }));

/** Orders demo screen: configured purely declaratively without modifying DataGrid. */
export const ordersConfig: GridConfig = {
  screenKey: 'orders',
  title: 'Siparişler',
  itemLabel: 'sipariş',
  baseUrl: '/api/grids/orders',
  editPermission: 'wms.operator',
  searchPlaceholder: 'Sipariş no, müşteri, iş emri…',
  detail: {
    url: (row) => `/api/grids/orders/${row.id}/detail`,
    isEmpty: (d) => !d || !Array.isArray((d as OrderDetailPayload).items) || (d as OrderDetailPayload).items.length === 0,
    emptyText: 'Bu siparişe ait ürün satırı bulunamadı.',
    render: ({ data }) => <OrderDetailView data={data as OrderDetailPayload} />,
  },
  tabs: [
    { key: 'all', label: 'Tümü' }, { key: 'pending', label: 'Bekleyen' }, { key: 'processing', label: 'İşlemde' },
    { key: 'ready', label: 'Hazır' }, { key: 'shipped', label: 'Sevk edildi' }, { key: 'cancelled', label: 'İptal' },
  ],
  menu: [
    {
      id: 'reserve', label: 'Stok Rezerve Et', style: 'secondary', permission: 'wms.operator', action: 'reserve',
      icon: <Lock className="h-3 w-3" />,
      confirm: { title: 'Stok rezerve et', message: (n) => `${n} sipariş için stok rezerve edilecek. Yalnızca "Bekliyor" durumundakiler güncellenir.` },
    },
    {
      id: 'workorder', label: 'İş Emri Oluştur', style: 'primary', permission: 'wms.operator', action: 'create-workorder',
      icon: <ListChecks className="h-3 w-3" />,
      confirm: { title: 'İş emri oluştur', message: (n) => `${n} sipariş için iş emri oluşturulacak.` },
    },
    {
      type: 'submenu', id: 'more', label: 'İşlemler', items: [
        {
          id: 'set-priority', label: 'Öncelik değiştir…', permission: 'wms.operator', action: 'set-priority',
          icon: <Flag className="h-3 w-3" />,
          form: ({ ctx, submit, cancel }) => <PriorityBulkForm ctx={ctx} submit={submit} cancel={cancel} />,
        },
        {
          id: 'cancel', label: 'Siparişi iptal et', style: 'danger', permission: 'wms.manager', action: 'cancel',
          icon: <XCircle className="h-3 w-3" />,
          confirm: { title: 'Siparişleri iptal et', message: (n) => `${n} sipariş iptal edilecek. Bu işlem geri alınamaz.` },
        },
        { type: 'separator' },
        { id: 'single', label: 'Tek kayıt işlemi (örnek)', selection: 'one', run: async () => {} },
      ],
    },
  ],
  defaultSort: [{ id: 'orderDate', dir: 'desc' }],
  columns: [
    {
      id: 'orderNo', header: 'Sipariş no', type: 'text', width: 130,
      cell: {
        kind: 'twoLine',
        subValue: (r) => (r.status === 'Bekliyor' && !r.workOrderNo ? 'Beklemede' : undefined),
        subTones: { 'Beklemede': 'amber' },
        onClick: () => {},
      },
    },
    { id: 'channelOrderNo', header: 'Kanal sipariş no', type: 'text', width: 140 },
    { id: 'workOrderNo', header: 'İş emri', type: 'text', width: 105, cell: { kind: 'link', onClick: () => {} } },
    { id: 'orderDate', header: 'Sipariş tarihi', type: 'datetime', width: 130 },
    { id: 'createdAt', header: 'Kayıt tarihi', type: 'datetime', width: 130 },
    {
      id: 'customerId', header: 'Müşteri', type: 'lookup', width: 165, displayField: 'customerName', sortField: 'customerName',
      lookup: { url: '/api/grids/orders/lookups/customers' }, cell: { kind: 'text' },
    },
    { id: 'channel', header: 'Kanal', type: 'list', width: 110, options: opt('Trendyol', 'Hepsiburada', 'Shopify', 'Amazon', 'n11', 'Web mağaza') },
    { id: 'carrier', header: 'Kargo', type: 'list', width: 110, options: opt('Yurtiçi Kargo', 'Sürat Kargo', 'HepsiJet', 'MNG Kargo', 'Aras Kargo') },
    {
      id: 'priority', header: 'Öncelik', type: 'list', width: 110, options: opt('Yüksek', 'Normal', 'Düşük'),
      cell: { kind: 'dropdown', options: opt('Yüksek', 'Normal', 'Düşük') },
      emphasis: (r) => (r.priority === 'Yüksek' ? 'danger' : undefined),
    },
    { id: 'status', header: 'Durum', type: 'list', width: 120, options: opt(...Object.keys(statusTones)), cell: { kind: 'badge', tones: statusTones } },
    { id: 'lineCount', header: 'Satır', type: 'number', width: 70, align: 'right' },
    { id: 'quantity', header: 'Adet', type: 'number', width: 70, align: 'right' },
    { id: 'progressPct', header: 'İlerleme', type: 'number', width: 150, cell: { kind: 'progress', labelField: 'progressLabel' } },
    {
      id: 'cutoffAt', header: 'Cut-off', type: 'datetime', width: 130,
      cell: {
        kind: 'custom',
        render: ({ value }) => (value ? <span className="block truncate">{formatDateTime(value)}</span> : <span className="font-semibold text-rose-700">Kural yok</span>),
      },
    },
    { id: 'orderType', header: 'Tip', type: 'list', width: 70, options: opt('B2B', 'B2C') },
    { id: 'isGift', header: 'Hediye', type: 'bool', width: 80, align: 'center', cell: { kind: 'checkbox' } },
  ],
};

export function OrdersScreen({ authToken, roles = [] }: { authToken?: string; roles?: string[] }) {
  return <DataGrid config={ordersConfig} authToken={authToken} roles={roles} />;
}
