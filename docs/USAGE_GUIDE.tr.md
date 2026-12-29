# Data-Grid Geliştirici Kullanım Kılavuzu

> **English guide:** [USAGE_GUIDE.md](USAGE_GUIDE.md)

Bu kılavuz, `DataGrid` bileşeninin kaynak kodunu değiştirmeden yalnızca konfigürasyonla yeni bir liste ekranı, kolon, hücre tipi, özel React bileşeni ve üst menü butonu eklemeyi açıklar.

---

## 1. Yeni Ekran Ekleme

### Backend (`backend/Wms.Api/Grid/`)
1. İzinli kolonlar ve isteğe bağlı sekmelerle bir `GridDefinition` tanımlayın (örnek: `ProductGrid.cs`):
   ```csharp
   public static readonly GridDefinition Definition = new(
       Key: "shipments",
       Table: "shipments",
       IdColumn: "id",
       Columns:
       [
           new("id", "id", ColType.Number, Filterable: false),
           new("trackingNo", "tracking_no", ColType.Text, Searchable: true),
           new("status", "status", ColType.List),
           new("createdAt", "created_at", ColType.Date),
       ],
       Tabs:
       [
           new("all", "TRUE"),
           new("inTransit", "status = 'Yolda'"),
       ]);
   ```
2. Ortak endpoint'leri route grubuna bağlayın:
   ```csharp
   var g = app.MapGroup("/api/grids/shipments").WithTags("Shipments Grid");
   GridEndpoints.Map(g, Definition, ds);         // POST /query, /count, /tab-counts
   LayoutAndExport.Map(g, Definition, ds);       // GET/PUT/DELETE /layout, POST /export
   BulkEndpoints.Map(g, Definition, ds, [...]);  // POST /bulk/{action}
   ```
3. `backend/Wms.Api/Program.cs` dosyasına `app.MapShipmentGrid(gridDs);` çağrısını ekleyin.

### Frontend (`web/src/screens/`)
Bir `GridConfig` nesnesi tanımlayıp `<DataGrid />` bileşenine verin:

```tsx
import { DataGrid } from '../components/data-grid/DataGrid';
import type { GridConfig } from '../components/data-grid/types';

export const shipmentsConfig: GridConfig = {
  screenKey: 'shipments',
  title: 'Sevkiyatlar',
  itemLabel: 'sevkiyat',
  baseUrl: '/api/grids/shipments',
  defaultSort: [{ id: 'createdAt', dir: 'desc' }],
  columns: [
    { id: 'trackingNo', header: 'Takip no', type: 'text', width: 150 },
    { id: 'status', header: 'Durum', type: 'list', width: 120, options: [{ value: 'Yolda', label: 'Yolda' }] },
    { id: 'createdAt', header: 'Tarih', type: 'datetime', width: 140 },
  ],
};

export function ShipmentsScreen() {
  return <DataGrid config={shipmentsConfig} roles={['wms.operator']} />;
}
```

---

## 2. Kolon Ekleme ve Ayarlar

- **Sunucu izinli listesi:** Yeni kolonu `GridDefinition.Columns` dizisine ekleyin. Bu listede bulunmayan bir alan için gelen sıralama, filtreleme veya dışa aktarma istekleri sunucu tarafından HTTP `400` ile reddedilir.
- **Frontend `ColumnConfig` seçenekleri:**
  - `type`: `'text' | 'number' | 'date' | 'datetime' | 'list' | 'bool' | 'lookup'`
  - `sortable`, `filterable`, `hideable`, `exportable`, `defaultVisible` (tümü varsayılan `true`)
  - `width`, `minWidth`, `align` (`'left' | 'right' | 'center'`)
  - `displayField` / `sortField`: filtre anahtarı ile gösterim/sıralama alanı farklıysa kullanılır (ör. `customerId` lookup filtresi + `customerName` gösterim ve sıralama).
  - **Kayıtlı düzen uyumluluğu:** Sonradan eklenen kolonlar kullanıcıların kayıtlı düzenlerini bozmaz, sona eklenir; kaldırılan kolonlar açılışta yok sayılır.

---

## 3. Hücre Tipleri ve Özel React Bileşeni

`ColumnConfig.cell` alanı ile hazır hücre tipleri seçilebilir (`web/src/components/data-grid/cells.tsx`):

| `cell.kind` | Davranış |
|---|---|
| `text`, `number`, `date`, `datetime`, `bool` | Türkçe biçimleme (`1.248`, `dd.MM.yyyy`, `dd.MM.yyyy HH:mm`), sığmayan metinde `…` ve üzerine gelince tam metin. |
| `link` | Tıklanabilir bağlantı veya aksiyon (`href` ya da `onClick`). |
| `badge` | `tones` haritasıyla renklendirilen durum rozeti (`gray`, `blue`, `green`, `amber`, `red`, `purple`). |
| `progress` | İlerleme çubuğu ve isteğe bağlı `labelField` alt etiketi. |
| `twoLine` | Üst satır + `subField` veya `subValue(row)` ile ikinci satır rozeti (ör. sipariş no + `"Beklemede"`). |
| `checkbox`, `dropdown` | Hücre içi düzenlenebilir kontroller. Satır seçimini tetiklemez; değişiklik `PATCH {baseUrl}/{id}` ile sunucuya kaydedilir, hata olursa eski değere döner ve mesaj gösterilir. |
| `button`, `icon` | Satır içi aksiyon kontrolleri (tıklama satır seçimini tetiklemez). |
| `custom` | Dışarıdan herhangi bir React bileşenini hücrede gösterir: |

```tsx
{
  id: 'unitPrice',
  header: 'Birim fiyat',
  type: 'number',
  align: 'right',
  cell: {
    kind: 'custom',
    render: ({ row, value }) => (
      <span className="font-mono font-semibold">{String(value)} TL</span>
    ),
  },
}
```

---

## 4. Üst Menü Butonu ve Toplu İşlem Ekleme

`GridConfig.menu` dizisine buton, `submenu` veya `separator` eklenir:

```tsx
menu: [
  {
    id: 'dispatch',
    label: 'Sevk Et',
    style: 'primary',                 // 'primary' | 'secondary' | 'danger'
    permission: 'wms.operator',       // Yetki yoksa gizlenir; sunucu da X-Roles ile doğrular
    selection: 'atLeastOne',          // 'none' | 'one' | 'atLeastOne'
    isEnabled: (ctx) => ctx.count <= 10_000,
    confirm: {
      title: 'Sevk onayı',
      message: (n) => `${n} kayıt sevk edilecek.`,
    },
    action: 'dispatch',               // POST {baseUrl}/bulk/dispatch (idempotencyKey otomatik)
  },
]
```

Sunucu tarafında aynı anahtarı `BulkEndpoints.Map(...)` içine ekleyin:

```csharp
new BulkAction(
    Key: "dispatch",
    Role: "wms.operator",
    EligibleSql: "status = 'Hazır'",
    SetSql: "status = 'Yolda'")
```

İşleme uygun olmayan seçili kayıtlar otomatik olarak `failed` sayılır ve arayüzde özetlenir (ör. `"48 kayıt güncellendi, 2 kayıt güncellenemedi"`).

---

## 5. Alt Çubuk "Veri Yükle" ve Tema Değişkenleri

- **Veri yükle butonu:** Varsayılan olarak yerleşik bir bilgilendirme modal popup'ı açar. Dışarıdan kendi pencerenizi bağlamak için `config.onUpload` callback'ini verebilirsiniz.
- **Tema değişkenleri:** Renk, yazı tipi boyutu, seçili/hover satır ve aktif filtre vurguları `web/src/index.css` içindeki CSS değişkenlerinden gelir (`--grid-font-size`, `--grid-accent`, `--grid-link`, `--grid-header-bg`, `--grid-toolbar-bg`, `--grid-row-hover`, `--grid-row-selected`, `--grid-row-selected-hover`, `--grid-filter-active`).
