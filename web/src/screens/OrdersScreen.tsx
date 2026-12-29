import { Lock, ListChecks, XCircle } from 'lucide-react';
import { DataGrid } from '../components/data-grid/DataGrid';
import { formatDateTime } from '../components/data-grid/format';
import type { GridConfig, Tone } from '../components/data-grid/types';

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
  searchPlaceholder: 'Sipariş no, müşteri, iş emri…',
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

// Demo roles; server enforces authorization via the X-Roles header
const DEMO_ROLES = ['wms.operator', 'wms.manager'];

export function OrdersScreen() {
  return <DataGrid config={ordersConfig} roles={DEMO_ROLES} />;
}
