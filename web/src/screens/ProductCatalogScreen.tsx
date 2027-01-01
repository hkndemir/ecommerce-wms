import { CheckCircle2, PauseCircle, TrendingUp } from 'lucide-react';
import { DataGrid } from '../components/data-grid/DataGrid';
import type { GridConfig, Tone } from '../components/data-grid/types';

const stockTones: Record<string, Tone> = {
  'Yeterli': 'green',
  'Kritik': 'amber',
  'Tükendi': 'red',
};
const opt = (...v: string[]) => v.map((x) => ({ value: x, label: x }));
const tl = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });

/**
 * Second demo screen: Product Catalog (1,000,000 synthetic rows).
 * Built purely via configuration without touching DataGrid implementation code.
 */
export const productCatalogConfig: GridConfig = {
  screenKey: 'catalog-products',
  title: 'Ürün Kataloğu (1M)',
  itemLabel: 'ürün',
  baseUrl: '/api/grids/catalog-products',
  editPermission: 'wms.operator',
  searchPlaceholder: 'SKU, barkod veya ürün adı…',
  tabs: [
    { key: 'all', label: 'Tümü' },
    { key: 'active', label: 'Aktif' },
    { key: 'critical', label: 'Kritik Stok' },
    { key: 'out', label: 'Tükendi' },
    { key: 'inactive', label: 'Pasif' },
  ],
  menu: [
    {
      id: 'activate', label: 'Aktifleştir', style: 'primary', permission: 'wms.operator', action: 'activate',
      icon: <CheckCircle2 className="h-3 w-3" />,
      confirm: { title: 'Ürünleri aktifleştir', message: (n) => `${n} ürün satışa açılacak (yalnızca pasif olanlar güncellenir).` },
    },
    {
      id: 'deactivate', label: 'Pasifleştir', style: 'danger', permission: 'wms.manager', action: 'deactivate',
      icon: <PauseCircle className="h-3 w-3" />,
      confirm: { title: 'Ürünleri pasifleştir', message: (n) => `${n} ürün pasife alınacak.` },
    },
    { type: 'separator' },
    {
      id: 'price-up', label: 'Fiyat +%5', style: 'secondary', permission: 'wms.manager', action: 'price-up-5',
      icon: <TrendingUp className="h-3 w-3" />,
      confirm: { title: 'Toplu fiyat artışı', message: (n) => `${n} aktif ürünün birim fiyatı %5 artırılacak.` },
    },
  ],
  defaultSort: [{ id: 'updatedAt', dir: 'desc' }],
  columns: [
    { id: 'sku', header: 'SKU', type: 'text', width: 130, cell: { kind: 'twoLine', subField: 'stockStatus', subTones: stockTones } },
    { id: 'barcode', header: 'Barkod', type: 'text', width: 140 },
    { id: 'name', header: 'Ürün adı', type: 'text', width: 260 },
    { id: 'brand', header: 'Marka', type: 'list', width: 120, options: opt('TechPro', 'NovaLine', 'AnadoluTech', 'İzmirLabs', 'KuzeyGear', 'EgeHome', 'MarmaraStyle', 'AtlasPro') },
    { id: 'category', header: 'Kategori', type: 'list', width: 120, options: opt('Elektronik', 'Aksesuar', 'Ev & Yaşam', 'Ofis', 'Oyuncu', 'Ses & Görüntü', 'Aydınlatma', 'Giyilebilir') },
    {
      id: 'unitPrice', header: 'Birim fiyat', type: 'number', width: 120, align: 'right',
      // Example of mounting an arbitrary external React element inside a cell
      cell: { kind: 'custom', render: ({ value }) => <span className="font-mono font-medium text-slate-800">{typeof value === 'number' ? tl.format(value) : ''}</span> },
    },
    { id: 'stockQty', header: 'Stok', type: 'number', width: 85, align: 'right', emphasis: (r) => (Number(r.stockQty) === 0 ? 'danger' : Number(r.stockQty) < Number(r.minStock) ? 'warn' : undefined) },
    { id: 'minStock', header: 'Min. stok', type: 'number', width: 85, align: 'right' },
    { id: 'stockStatus', header: 'Stok durumu', type: 'list', width: 115, options: opt('Yeterli', 'Kritik', 'Tükendi'), cell: { kind: 'badge', tones: stockTones } },
    { id: 'isActive', header: 'Aktif', type: 'bool', width: 75, align: 'center', cell: { kind: 'checkbox' } },
    { id: 'updatedAt', header: 'Güncelleme', type: 'datetime', width: 135 },
  ],
};

export function ProductCatalogScreen({ authToken, roles = [] }: { authToken?: string; roles?: string[] }) {
  return <DataGrid config={productCatalogConfig} authToken={authToken} roles={roles} />;
}
