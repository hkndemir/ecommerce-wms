# Data-Grid Geliştirici Kullanım Kılavuzu

> **English guide:** [USAGE_GUIDE.md](USAGE_GUIDE.md)

Bu kılavuz, projedeki yeniden kullanılabilir **Data-Grid** bileşenini (`web/src/components/data-grid/DataGrid.tsx`) ve sunucu motorunu (`backend/Wms.Api/Grid/`) başka bir geliştiricinin kaynak kodu değiştirmeden nasıl kullanacağını adım adım açıklar. Yeni ekran ekleme, veritabanı indeksleme, kimlik doğrulama, kolon/hücre yapılandırması, satır içi düzenleme, toplu işlemler, form destekli aksiyonlar, CSV dışa aktarma, tema özelleştirme ve HTTP API sözleşmesinin tamamını kapsar.

---

## İçindekiler

1. [Genel Bakış ve Ön Gereksinimler](#1-genel-bakış-ve-ön-gereksinimler)
2. [Hızlı Başlangıç: Sıfırdan Yeni Ekran Ekleme](#2-hızlı-başlangıç-sıfırdan-yeni-ekran-ekleme)
3. [Kimlik Doğrulama (JWT), Roller ve Güvenlik](#3-kimlik-doğrulama-jwt-roller-ve-güvenlik)
4. [Backend Yapılandırma Referansı](#4-backend-yapılandırma-referansı)
5. [Frontend Yapılandırma Referansı](#5-frontend-yapılandırma-referansı)
6. [Hücre Tipleri, Satır İçi Düzenleme ve Özel React Bileşenleri](#6-hücre-tipleri-satır-içi-düzenleme-ve-özel-react-bileşenleri)
7. [Filtreleme, Arama ve Sıralama Kuralları](#7-filtreleme-arama-ve-sıralama-kuralları)
8. [Üst Menü, Seçim ve Toplu İşlemler (Bulk Actions)](#8-üst-menü-seçim-ve-toplu-işlemler-bulk-actions)
9. [Kolon Yönetimi, Kayıtlı Düzenler ve CSV Dışa Aktarma](#9-kolon-yönetimi-kayıtlı-düzenler-ve-csv-dışa-aktarma)
10. [HTTP API Sözleşmesi ve Örnek İstekler](#10-http-api-sözleşmesi-ve-örnek-istekler)
11. [Klavye Kısayolları ve Erişilebilirlik](#11-klavye-kısayolları-ve-erişilebilirlik)
12. [Veri Yükle Kancası ve Tema Özelleştirme](#12-veri-yükle-kancası-ve-tema-özelleştirme)
13. [Satır Açma ve Detay Paneli (`GridConfig.detail`)](#13-satır-açma-ve-detay-paneli-gridconfigdetail)
14. [Sorun Giderme ve Sık Karşılaşılan Hatalar](#14-sorun-giderme-ve-sık-karşılaşılan-hatalar)

---

## 1. Genel Bakış ve Ön Gereksinimler

Data-Grid mimarisi **tamamen bildirimsel (konfigürasyon tabanlı)** çalışır. Yeni bir liste ekranı eklemek için `DataGrid.tsx` veya ortak sorgu motorunu değiştirmeniz gerekmez:

| Katman | Ne Tanımlarsınız? | Hazır Gelen Özellikler |
|---|---|---|
| **PostgreSQL** | Tablonuz + önerilen B-tree / `pg_trgm` indeksleri | `tr_icu` Türkçe sıralama, `tr_lower()` ile `İ/i` ve `I/ı` doğru arama, `grid_user_configs` ve `grid_idempotency` tabloları |
| **Backend (.NET 10)** | `GridDefinition` + `Map(...)` çağrıları | Sunucu taraflı sayfalama, derin sayfalama (`REPEATABLE READ` + flip-sort), çoklu sıralama, filtreleme, sekme sayıları, JWT rol kontrolü, idempotent toplu işlem, streaming CSV |
| **Frontend (React 19)** | `GridConfig` nesnesi + `<DataGrid />` | 14 hazır hücre tipi + `custom` React bileşeni, satır içi düzenleme + geri alma, sayfa dışı *"Tümünü seç"*, kolon sürükle-bırak/sabitleme/boyutlandırma, WAI-ARIA klavye gezintisi |

### Ortam Değişkenleri ve Temel Ayarlar

- **Backend veritabanı bağlantısı (`backend/Wms.Api/appsettings.json` veya env):**
  - `ConnectionStrings:DefaultConnection` (veya ortam değişkeni `ConnectionStrings__DefaultConnection`)
- **JWT imzalama anahtarı:**
  - `Auth:SigningKey` (en az **32 karakter**). `Development` ortamı dışında **zorunludur**; tanımlanmazsa uygulama açılmayı reddeder. Kod içi varsayılan anahtar yalnızca `Development` ortamında kullanılır.
- **Frontend API adresi (`web/.env` veya build argümanı):**
  - `VITE_API_URL` — varsayılan: `http://localhost:5050`. Aynı origin üzerinden reverse proxy (ör. Docker/Nginx) kullanıyorsanız boş string (`""`) verebilirsiniz.

---

## 2. Hızlı Başlangıç: Sıfırdan Yeni Ekran Ekleme

Örnek senaryo: `shipments` (Sevkiyatlar) adında yeni bir liste ekranı eklemek.

### Adım 1: Veritabanı Tablosu ve İndeksler

Çekirdek şema (`db/001_orders_schema.sql`) bir kez çalıştırılmış olmalıdır. Bu dosya aşağıdaki ortak nesneleri oluşturur:
- `pg_trgm` eklentisi
- `tr_icu` Türkçe ICU collation (`locale = 'tr-TR'`)
- `tr_lower(text)` fonksiyonu (`I -> ı`, `İ -> i` dönüşümü)
- `grid_user_configs` (kullanıcı düzenleri) ve `grid_idempotency` (toplu işlem tekilleştirme)

Kendi tablonuzu ve 1M+ satırda hızlı kalacak indeksleri ekleyin:

```sql
CREATE TABLE IF NOT EXISTS shipments (
  id           bigint PRIMARY KEY,
  tracking_no  text        NOT NULL,
  carrier      text        NOT NULL,
  status       text        NOT NULL,
  weight_kg    numeric(10,2) NOT NULL,
  is_urgent    boolean     NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- 1) Varsayılan sıralama indeksi: GridQueryBuilder'ın "DESC NULLS LAST, id DESC" kuralıyla birebir eşleşmeli
CREATE INDEX ix_shipments_created_at
  ON shipments (created_at DESC NULLS LAST, id DESC);

-- 2) Sekme/durum + varsayılan sıralama için bileşik indeks
CREATE INDEX ix_shipments_status
  ON shipments (status, created_at DESC NULLS LAST, id DESC);

-- 3) Türkçe metin sıralaması (opsiyonel, sık sıralanan metin kolonları için)
CREATE INDEX ix_shipments_tracking_sort
  ON shipments (tracking_no COLLATE tr_icu ASC NULLS LAST, id DESC);

-- 4) Genel arama ve "İçerir" filtresi için pg_trgm GIN indeksi (Searchable: true olan kolonlar)
CREATE INDEX ix_shipments_tracking_trgm
  ON shipments USING gin (tr_lower(tracking_no) gin_trgm_ops);

ANALYZE shipments;
```

> **Performans notu:** `GridQueryBuilder` tüm sıralamalara `NULLS LAST` ve deterministik tie-breaker olarak `id DESC` ekler. İndekslerinizi yukarıdaki gibi `(kolon DESC NULLS LAST, id DESC)` biçiminde tanımlamanız, PostgreSQL'in sıralama yapmadan doğrudan indeks taraması (Index Scan) kullanmasını sağlar.

### Adım 2: Backend Grid Tanımı ve Endpoint Kaydı

`backend/Wms.Api/Grid/ShipmentGrid.cs` dosyasını oluşturun (örnekler için `OrderGrid.cs` ve `ProductGrid.cs` dosyalarına bakabilirsiniz):

```csharp
using Npgsql;

namespace Wms.Api.Grid;

public static class ShipmentGrid
{
    public sealed record CellPatch(string Field, string Value);

    public static readonly GridDefinition Definition = new(
        Key: "shipments",
        Table: "shipments",
        IdColumn: "id",
        Columns:
        [
            new("id", "id", ColType.Number, Filterable: false),
            new("trackingNo", "tracking_no", ColType.Text, Searchable: true),
            new("carrier", "carrier", ColType.List),
            new("status", "status", ColType.List),
            new("weightKg", "weight_kg", ColType.Number),
            new("isUrgent", "is_urgent", ColType.Bool),
            new("createdAt", "created_at", ColType.Date),
        ],
        Tabs:
        [
            new("all", "TRUE"),
            new("ready", "status = 'Hazır'"),
            new("inTransit", "status = 'Yolda'"),
            new("delivered", "status = 'Teslim edildi'"),
        ],
        ReadRole: "wms.viewer",
        ExportRole: "wms.viewer");

    public static void MapShipmentGrid(this IEndpointRouteBuilder app, NpgsqlDataSource ds)
    {
        var g = app.MapGroup("/api/grids/shipments").WithTags("Shipments Grid");

        // 1) Ortak okuma, düzen ve CSV dışa aktarma endpoint'leri
        GridEndpoints.Map(g, Definition, ds);         // POST /query, /count, /tab-counts
        LayoutAndExport.Map(g, Definition, ds);       // GET/PUT/DELETE /layout, POST /export

        // 2) Toplu işlemler
        BulkEndpoints.Map(g, Definition, ds,
        [
            new BulkAction(
                Key: "dispatch",
                Role: "wms.operator",
                EligibleSql: "status = 'Hazır'",
                SetSql: "status = 'Yolda'"),
            new BulkAction(
                Key: "cancel",
                Role: "wms.manager",
                EligibleSql: "status NOT IN ('Teslim edildi', 'İptal')",
                SetSql: "status = 'İptal'"),
        ]);

        // 3) İsteğe bağlı: Satır içi düzenleme (checkbox / dropdown hücreleri için)
        g.MapPatch("/{id:long}", async (long id, CellPatch p, HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireRole(http, "wms.operator") is { } authErr) return authErr;
            if (p.Field != "isUrgent" || p.Value is not ("true" or "false"))
                return Results.BadRequest(new { error = "Bu alan düzenlenemez veya değer geçersiz" });

            await using var cmd = ds.CreateCommand("UPDATE shipments SET is_urgent = @v WHERE id = @id");
            cmd.Parameters.AddWithValue("v", p.Value == "true");
            cmd.Parameters.AddWithValue("id", id);
            return await cmd.ExecuteNonQueryAsync(ct) == 1
                ? Results.Ok()
                : Results.NotFound(new { error = "Kayıt bulunamadı" });
        });
    }
}
```

Ardından `backend/Wms.Api/Program.cs` dosyasına route kaydını ekleyin:

```csharp
app.MapOrderGrid(gridDs);
app.MapProductGrid(gridDs);
app.MapShipmentGrid(gridDs); // <-- yeni ekran
```

### Adım 3: Frontend Ekran Konfigürasyonu

`web/src/screens/ShipmentsScreen.tsx` dosyasını oluşturun:

```tsx
import { Truck, XCircle } from 'lucide-react';
import { DataGrid } from '../components/data-grid/DataGrid';
import type { GridConfig, Tone } from '../components/data-grid/types';

const statusTones: Record<string, Tone> = {
  'Hazır': 'amber',
  'Yolda': 'blue',
  'Teslim edildi': 'green',
  'İptal': 'gray',
};
const opt = (...v: string[]) => v.map((x) => ({ value: x, label: x }));

export const shipmentsConfig: GridConfig = {
  screenKey: 'shipments',
  title: 'Sevkiyatlar',
  itemLabel: 'sevkiyat',
  baseUrl: '/api/grids/shipments',
  searchPlaceholder: 'Takip no ara…',
  defaultPageSize: 50,
  defaultSort: [{ id: 'createdAt', dir: 'desc' }],
  tabs: [
    { key: 'all', label: 'Tümü' },
    { key: 'ready', label: 'Hazır' },
    { key: 'inTransit', label: 'Yolda' },
    { key: 'delivered', label: 'Teslim edildi' },
  ],
  menu: [
    {
      id: 'dispatch',
      label: 'Sevk Et',
      style: 'primary',
      icon: <Truck className="h-3 w-3" />,
      permission: 'wms.operator',
      selection: 'atLeastOne',
      action: 'dispatch',
      confirm: {
        title: 'Sevk onayı',
        message: (n) => `${n} sevkiyat yola çıkarılacak. Yalnızca "Hazır" durumundakiler güncellenir.`,
      },
    },
    {
      id: 'cancel',
      label: 'İptal Et',
      style: 'danger',
      icon: <XCircle className="h-3 w-3" />,
      permission: 'wms.manager',
      action: 'cancel',
      confirm: {
        title: 'Sevkiyat iptali',
        message: (n) => `${n} sevkiyat iptal edilecek.`,
      },
    },
  ],
  columns: [
    { id: 'trackingNo', header: 'Takip no', type: 'text', width: 160, hideable: false },
    { id: 'carrier', header: 'Kargo', type: 'list', width: 130, options: opt('Yurtiçi Kargo', 'Aras Kargo', 'HepsiJet') },
    { id: 'status', header: 'Durum', type: 'list', width: 120, options: opt(...Object.keys(statusTones)), cell: { kind: 'badge', tones: statusTones } },
    { id: 'weightKg', header: 'Ağırlık (kg)', type: 'number', width: 110, align: 'right' },
    { id: 'isUrgent', header: 'Acil', type: 'bool', width: 70, align: 'center', cell: { kind: 'checkbox' } },
    { id: 'createdAt', header: 'Oluşturma', type: 'datetime', width: 140 },
  ],
};

export function ShipmentsScreen({ authToken, roles = [] }: { authToken?: string; roles?: string[] }) {
  return <DataGrid config={shipmentsConfig} authToken={authToken} roles={roles} />;
}
```

### Adım 4: Uygulama Kabuğuna Bağlama

`<DataGrid />` yüksekliği kapsayıcı `flex` konteynerinden (`flex min-h-0 flex-1 flex-col`) alır. Kullanıcı değiştiğinde kayıtlı düzenin ve seçimin sıfırlanıp yeniden yüklenmesi için bileşene **`key={session.user}`** vermeniz önerilir:

```tsx
<div className="flex h-screen flex-col p-5">
  <ShipmentsScreen key={session.user} authToken={session.token} roles={session.roles} />
</div>
```

> **Önemli:** Tablonuzun her satırında benzersiz sayısal bir **`id`** alanı dönmelidir (`GridDefinition.Columns` içinde `id` mutlaka bulunmalıdır). Satır seçimi, `PATCH /{id}`, hariç tutma (`excludedIds`) ve derin sayfalama bu alanı kullanır.

---

## 3. Kimlik Doğrulama (JWT), Roller ve Güvenlik

Tüm grid endpoint'leri **sunucu tarafından imzalanmış HMAC-SHA256 (HS256) JWT Bearer token** ile korunur (`backend/Wms.Api/Grid/GridAuth.cs`).

- İstekler `Authorization: Bearer <token>` başlığı ile gönderilir.
- İstemci tarafından manipüle edilebilen `X-Roles` veya `X-User` başlıkları **kesinlikle dikkate alınmaz**.
- Token yoksa veya geçersiz/süresi dolmuşsa sunucu **`401 Unauthorized`**, kullanıcıda gerekli rol yoksa **`403 Forbidden`** döner.
- Kayıtlı kullanıcı düzeni (`/layout`) kullanıcının JWT `sub` claim'i ve `screenKey` ikilisine göre saklanır.

### Yerleşik Demo Hesapları (`POST /api/auth/login`)

| Kullanıcı Adı | Parola | Görünen Ad | Roller | Yetki Özeti |
|---|---|---|---|---|
| `manager` | `manager123` | Yönetici | `wms.viewer`, `wms.operator`, `wms.manager` | Tüm işlemler (iptal, fiyat artışı vb. dahil) |
| `operator` | `operator123` | Operatör | `wms.viewer`, `wms.operator` | Görüntüleme, CSV, satır içi düzenleme, operasyonel toplu işlemler |
| `viewer` | `viewer123` | İzleyici | `wms.viewer` | Salt okunur görüntüleme, düzen kaydetme, CSV dışa aktarma |
| `guest` | `guest123` | Yetkisiz | `[]` | Hiçbir grid endpoint'ine erişemez (`403`) |
| `layout-a` / `layout-b` | `layout123` | Test Kullanıcı A/B | `wms.viewer` | Çoklu kullanıcı düzen izolasyon testleri için |

### UI ve Sunucu Yetki Eşleşmesi

1. **Frontend (`roles` prop + `MenuButton.permission`):** Kullanıcının `roles` dizisinde ilgili yetki yoksa üst menüdeki buton **gizlenir** (salt görsel kolaylık sağlar).
2. **Backend (`ReadRole`, `ExportRole`, `BulkAction.Role`, `GridAuth.RequireRole`):** Gerçek güvenlik sınırıdır. Biri doğrudan API isteği atsa bile JWT içindeki `roles` claim'i doğrulanır.

### Üretim Ortamına Uyarlama

Kendi kimlik sağlayıcınızla (Keycloak, Auth0, Entra ID, şirket içi OAuth2/JWT) entegre etmek için:
- `appsettings.json` veya secret manager üzerinden en az 32 karakterlik `Auth:SigningKey` sağlayın, **veya**
- `GridAuth.AuthenticateRequest` metodunu mevcut ASP.NET Core `HttpContext.User` / `ClaimsPrincipal` bilgisinden `GridPrincipal(userId, roles)` üretecek şekilde bağlayın.

---

## 4. Backend Yapılandırma Referansı

### `GridDefinition` (`backend/Wms.Api/Grid/GridModels.cs`)

| Özellik | Tip | Zorunlu | Varsayılan | Açıklama |
|---|---|---|---|---|
| `Key` | `string` | Evet | — | Ekranın benzersiz anahtarı (`grid_user_configs.screen_key`, `grid_idempotency` ön eki ve CSV dosya adı olarak kullanılır). Frontend `screenKey` ile eşleşmelidir. |
| `Table` | `string` | Evet | — | Statik PostgreSQL tablo adı. |
| `IdColumn` | `string` | Evet | — | Birincil anahtar kolonu (genellikle `"id"`, `bigint`). |
| `Columns` | `IReadOnlyList<GridColumn>` | Evet | — | Sunucu izinli listesi (allowlist). İstemciden gelen her sıralama, filtre ve export kolonu yalnızca buradan çözümlenir. |
| `Tabs` | `IReadOnlyList<GridTab>` | Evet | — | Sekme tanımları (`new GridTab("key", "SQL koşulu")`). Sekme kullanmıyorsanız `[new("all", "TRUE")]` verin. |
| `TabColumn` | `string?` | Hayır | `null` | Opsiyonel meta alanı. |
| `ReadRole` | `string` | Hayır | `"wms.viewer"` | `/query`, `/count`, `/tab-counts`, `/layout` ve lookup endpoint'leri için gerekli rol. |
| `ExportRole` | `string` | Hayır | `"wms.viewer"` | `POST /export` için gerekli rol. |

### `GridColumn`

| Özellik | Tip | Varsayılan | Açıklama |
|---|---|---|---|
| `Field` | `string` | — | API JSON alan adı (`camelCase`). Frontend `ColumnConfig.id`, `displayField` veya `sortField` bu adları kullanır. |
| `Sql` | `string` | — | Statik SQL kolon adı (`snake_case`). Kullanıcı girdisinden asla üretilmez. |
| `Type` | `ColType` | — | `Text`, `Number`, `Date`, `List`, `Bool`, `Lookup`. Hangi filtre operatörlerinin ve collation'ın uygulanacağını belirler. |
| `Sortable` | `bool` | `true` | `false` ise bu alanla gelen sıralama isteği HTTP `400` ile reddedilir. |
| `Filterable` | `bool` | `true` | `false` ise bu alanla gelen filtre isteği HTTP `400` ile reddedilir. |
| `Searchable` | `bool` | `false` | `true` olan kolonlar global arama kutusunda (`search`) `tr_lower(col) LIKE tr_lower(@p)` ile `OR` bağlanarak aranır. |
| `Exportable` | `bool` | `true` | `false` ise CSV export isteğinde bu alan reddedilir (`400`). |

### `GridTab`

```csharp
Tabs:
[
    new("all", "TRUE"),
    new("pending", "status IN ('Bekliyor','Tahsis edildi')"),
    new("shipped", "status = 'Sevk edildi'"),
]
```
- `Key == "all"` olduğunda ek sekme filtresi uygulanmaz.
- `POST /tab-counts` endpoint'i mevcut arama ve kolon filtrelerini koruyarak, **aktif sekme koşulunu dışarıda bırakarak** tüm sekmelerin sayısını tek bir SQL sorgusunda (`count(*) FILTER (WHERE ...)`) hesaplar.

---

## 5. Frontend Yapılandırma Referansı

### `<DataGrid />` Prop'ları

| Prop | Tip | Zorunlu | Varsayılan | Açıklama |
|---|---|---|---|---|
| `config` | `GridConfig` | Evet | — | Ekranın tüm kolon, sekme, menü ve endpoint yapılandırması. |
| `authToken` | `string` | Önerilen | `undefined` | Sunucudan alınan JWT Bearer token. Tüm API çağrılarında `Authorization: Bearer ...` başlığına eklenir. |
| `roles` | `string[]` | Hayır | `[]` | Oturumdaki kullanıcının rolleri. `MenuButton.permission` ile menü butonlarının görünürlüğünü belirler. |

### `GridConfig`

| Alan | Tip | Zorunlu | Varsayılan | Açıklama |
|---|---|---|---|---|
| `screenKey` | `string` | Evet | — | Ekran anahtarı (CSV indirme dosya adı `{screenKey}.csv` olarak kullanılır). |
| `baseUrl` | `string` | Evet | — | Ekranın backend route ön eki (ör. `'/api/grids/orders'`). |
| `columns` | `ColumnConfig[]` | Evet | — | Kolon listesi (varsayılan görüntü sırasını belirler). |
| `title` | `string` | Hayır | `undefined` | `<section aria-label={title}>` erişilebilirlik etiketi. |
| `itemLabel` | `string` | Hayır | `'kayıt'` | Seçim sayacında kullanılan tekil isim (ör. `'sipariş'` -> `"12 sipariş seçildi"`). |
| `tabs` | `TabConfig[]` | Hayır | `undefined` | Üst sekme çubuğu (`[{ key: 'all', label: 'Tümü' }, ...]`). İlk sekme varsayılan açılış sekmesidir. |
| `menu` | `MenuItem[]` | Hayır | `undefined` | Üst araç çubuğundaki aksiyon butonları, alt menüler ve ayırıcılar. Tanımlı değilse üst aksiyon çubuğu gizlenir. |
| `searchPlaceholder` | `string` | Hayır | `'Ara…'` | Genel arama kutusu yer tutucu metni. |
| `defaultSort` | `{ id: string; dir: 'asc' \| 'desc' }[]` | Hayır | `[]` | İlk yükleme ve "Varsayılana dön" sonrası sıralama. (`id`, `sortField ?? column.id` olmalıdır.) |
| `defaultPageSize` | `10 \| 25 \| 50 \| 100` | Hayır | `50` | İlk yükleme sayfa boyutu. |
| `onUpload` | `() => void` | Hayır | `undefined` | Alt çubuktaki **Veri yükle** butonuna basıldığında çalışacak özel fonksiyon. Verilmezse yerleşik bilgilendirme modal'ı açılır. |

### `ColumnConfig`

| Alan | Tip | Varsayılan | Açıklama |
|---|---|---|---|
| `id` | `string` | — | Kolonun benzersiz anahtarı ve sunucuya gönderilen **filtre** alan adı (`FilterSpec.Field`). |
| `header` | `string` | — | Kolon başlığı ve CSV dışa aktarma başlık metni. |
| `type` | `'text' \| 'number' \| 'date' \| 'datetime' \| 'list' \| 'bool' \| 'lookup'` | — | Hem filtre arayüzünü hem de varsayılan hücre biçimleyicisini belirler. |
| `displayField` | `string` | `id` | Hücrede gösterilecek ve CSV export'ta istenecek veri alanı. |
| `sortField` | `string` | `id` | Sıralama tıklandığında sunucuya gönderilecek alan adı. |
| `cell` | `CellSpec` | `type`'tan türetilir | Hücre görselleştirici veya satır içi düzenleyici. |
| `width` | `number` | `120` | Varsayılan piksel genişliği. |
| `minWidth` | `number` | `60` | Yeniden boyutlandırmada izin verilen minimum genişlik. |
| `align` | `'left' \| 'right' \| 'center'` | `'left'` | Başlık ve hücre hizalaması. |
| `sortable` | `boolean` | `true` | `false` ise başlık tıklanabilir sıralama butonu olmaz. |
| `filterable` | `boolean` | `true` | `false` ise kolon altındaki filtre kutusu gizlenir. |
| `hideable` | `boolean` | `true` | `false` ise "Kolonlar" panelinde gizlenemez ve kayıtlı düzende gizli kalamaz. |
| `exportable` | `boolean` | `true` | `false` ise CSV dışa aktarmaya dahil edilmez. |
| `defaultVisible` | `boolean` | `true` | `false` ise varsayılan düzende gizli başlar (kullanıcı panelden açabilir). |
| `options` | `{ value: string; label: string }[]` | `undefined` | `type: 'list'` kolonlarında çoklu seçim filtre seçenekleri. |
| `lookup` | `{ url: string }` | `undefined` | `type: 'lookup'` kolonlarında sunucu taraflı arama endpoint'i (`GET {url}?q=...`). |
| `emphasis` | `(row: Row) => 'danger' \| 'warn' \| undefined` | `undefined` | Koşula bağlı kırmızı (`danger`) veya kehribar (`warn`) kalın metin vurgusu. |

### `displayField`, `sortField` ve Uzaktan `lookup` Kullanımı

Bir kolonda ID ile filtreleme yaparken ekranda isim göstermek ve isme göre sıralamak istiyorsanız:

1. **Backend:** `GridDefinition.Columns` içinde her iki kolonu da tanımlayın ve lookup endpoint'ini ekleyin:
   ```csharp
   new("customerId", "customer_id", ColType.Lookup, Sortable: false),
   new("customerName", "customer_name", ColType.Text, Searchable: true),
   ```
   Lookup endpoint'i `GET /api/grids/orders/lookups/customers?q=aranan` çağrısına `[{ "id": 42, "name": "İstanbul Lojistik" }, ...]` JSON dizisi dönmelidir.

2. **Frontend:**
   ```tsx
   {
     id: 'customerId',          // Filtre sunucuya field: "customerId" olarak gider
     displayField: 'customerName', // Hücrede ve CSV'de customerName gösterilir
     sortField: 'customerName', // Sıralama field: "customerName" olarak gider
     header: 'Müşteri',
     type: 'lookup',
     width: 165,
     lookup: { url: '/api/grids/orders/lookups/customers' },
     cell: { kind: 'text' },
   }
   ```

---

## 6. Hücre Tipleri, Satır İçi Düzenleme ve Özel React Bileşenleri

`ColumnConfig.cell` belirtilmezse kolon `type` değerine göre varsayılan render seçilir: `number -> number`, `date -> date`, `datetime -> datetime`, `bool -> bool`, diğerleri -> `text`.

### Yerleşik 14 Hücre Tipi (`web/src/components/data-grid/cells.tsx`)

| `cell.kind` | Ek Parametreler | Görünüm ve Davranış |
|---|---|---|
| `text` | — | Metni tek satırda taşarsa `…` ile keser, `title` tooltip ile tam metni gösterir. |
| `number` | — | Türkçe sayı biçimi (`1.248`, `12.500,75`). |
| `date` | — | `Europe/Istanbul` saat diliminde `dd.MM.yyyy` (ör. `31.12.2026`). |
| `datetime` | — | `Europe/Istanbul` saat diliminde `dd.MM.yyyy HH:mm` (ör. `31.12.2026 14:35`). |
| `bool` | — | Salt okunur gösterim: `true` için `✓`, `false` için `–` (`aria-label="Evet/Hayır"`). |
| `link` | `href?(row)`, `onClick?(row)`, `bold?` | `href` varsa `<a href>`, yoksa `<button>` render eder. Boş değerde `–` gösterir. Tıklama satır seçimini tetiklemez. |
| `badge` | `tones?: Record<string, Tone>` | Değerine göre renklendirilmiş pill rozet. Desteklenen `Tone` değerleri: `'gray'`, `'blue'`, `'green'`, `'amber'`, `'red'`, `'purple'`. |
| `progress` | `labelField?: string` | `0–100` arası WAI-ARIA `progressbar` + opsiyonel alt açıklama alanı (ör. `progressLabel`). |
| `twoLine` | `subField?`, `subValue?(row)`, `subTones?`, `onClick?(row)` | Üst satırda kalın bağlantı/metin + alt satırda koşullu rozet (ör. sipariş no + `"Beklemede"`). |
| `checkbox` | — | **Satır içi düzenlenebilir onay kutusu.** `PATCH {baseUrl}/{id}` ile kaydedilir. |
| `dropdown` | `options: Option[]` | **Satır içi düzenlenebilir açılır liste.** `PATCH {baseUrl}/{id}` ile kaydedilir. |
| `button` | `label: string`, `onClick(row)` | Satır içi aksiyon butonu (tıklama satır seçimini tetiklemez). |
| `icon` | `icon: ReactNode`, `label: string`, `onClick?(row)` | İkon butonu (`aria-label` ve `title` zorunlu). |
| `custom` | `render: ({ row, value }) => ReactNode` | Herhangi bir React bileşenini doğrudan hücreye bağlar. |

### Örnek Hücre Yapılandırmaları

```tsx
// 1) Koşullu iki satırlı hücre (twoLine)
{
  id: 'orderNo',
  header: 'Sipariş no',
  type: 'text',
  width: 130,
  cell: {
    kind: 'twoLine',
    subValue: (r) => (r.status === 'Bekliyor' && !r.workOrderNo ? 'Beklemede' : undefined),
    subTones: { 'Beklemede': 'amber' },
    onClick: (r) => navigate(`/orders/${r.id}`),
  },
}

// 2) Özel React bileşeni (custom) + para birimi biçimleme
const tl = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
{
  id: 'unitPrice',
  header: 'Birim fiyat',
  type: 'number',
  width: 120,
  align: 'right',
  cell: {
    kind: 'custom',
    render: ({ value }) => (
      <span className="font-mono font-medium text-slate-800">
        {typeof value === 'number' ? tl.format(value) : '—'}
      </span>
    ),
  },
}

// 3) Koşullu hücre vurgusu (emphasis)
{
  id: 'stockQty',
  header: 'Stok',
  type: 'number',
  align: 'right',
  emphasis: (r) =>
    Number(r.stockQty) === 0 ? 'danger' : Number(r.stockQty) < Number(r.minStock) ? 'warn' : undefined,
}
```

### Satır İçi Düzenleme (`checkbox` ve `dropdown`) Nasıl Çalışır?

1. Kullanıcı hücredeki checkbox veya dropdown'ı değiştirdiğinde UI **iyimser güncelleme (optimistic update)** yapar ve satır seçimini etkilemez (`data-no-select` + `stopPropagation`).
2. `DataGrid` otomatik olarak şu isteği gönderir:
   ```http
   PATCH /api/grids/{screenKey}/{row.id}
   Authorization: Bearer <token>
   Content-Type: application/json

   { "field": "priority", "value": "Yüksek" }
   ```
   *(Not: `checkbox` hücreleri `value` alanını string `"true"` veya `"false"` olarak gönderir.)*
3. Sunucu 2xx dışında bir yanıt dönerse (ör. `403`, `400`, `500` veya ağ hatası) hücre otomatik olarak **eski değerine geri döner (rollback)** ve sağ altta hata mesajı (toast) gösterilir.
4. **Güvenlik:** Backend'deki `MapPatch` handler'ında mutlaka izinli alan ve geçerli değer kontrolü (`switch` / allowlist) yapın (örnek: `OrderGrid.cs`).

> **Özel bileşen (`custom`) ipucu:** Kendi `custom` hücrenizde tıklanabilir özel bir eleman (`div` veya üçüncü parti widget) koyarsanız, satır seçimini tetiklememesi için elemana `data-no-select` özniteliği ekleyin (`<button>`, `<a>`, `<input>`, `<select>` zaten otomatik korunur).
>
> **XSS Güvenliği:** Tüm yerleşik hücreler veriyi `innerHTML` kullanmadan doğrudan React metin düğümü olarak işler; `<script>` veya HTML içeren veriler güvenle düz metin olarak gösterilir.

---

## 7. Filtreleme, Arama ve Sıralama Kuralları

### Kolon Tipine Göre Desteklenen Filtre Operatörleri

Tüm filtre popover'ları `document.body`'ye portal edilir ve ekran kenarlarından taşmayacak şekilde konumlanır.

| Kolon Tipi | Desteklenen `op` Değerleri | Gereken Alanlar | Notlar |
|---|---|---|---|
| `text` | `contains`, `notContains`, `equals`, `startsWith`, `endsWith`, `empty`, `notEmpty` | `empty`/`notEmpty` hariç `value` | `tr_lower()` ile Türkçe büyük/küçük harf duyarsız (`İ/i`, `I/ı`). `LIKE` özel karakterleri (`%`, `_`, `\`) otomatik kaçırılır. Yazarken 300 ms debounce uygulanır. |
| `number` | `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `between`, `empty`, `notEmpty` | `between`: `value` + `value2`; `empty`/`notEmpty`: yok; diğerleri: `value` | Türkçe virgüllü ondalık (`100,50`, `1.250,50`), noktalı binlik (`1.250`, `1.000.000`) ve noktalı ondalık (`100.50`, `0.125`) yazımları doğru ayrıştırır. `IsInteger: true` kolonlara doğal `int4` parametre gönderilir. |
| `date` / `datetime` | `today`, `yesterday`, `last7`, `last30`, `thisMonth`, `before`, `after`, `between`, `empty`, `notEmpty` | `before`/`after`: `value` (ISO-8601); `between`: `value` + `value2` | Gün ve ay sınırları `Europe/Istanbul` saat dilimine göre hesaplanır. UI, `before`/`after`/`between` seçildiğinde tarih girilmeden eksik istek atmaz. |
| `list` | `in`, `notIn` | `values: string[]` | Çoklu seçim + "Hariç tut" (`notIn`, `NULL` değerleri de kapsar). |
| `bool` | `all`, `yes`, `no` | Yok | `all` seçildiğinde filtre kaldırılır. |
| `lookup` | `in`, `notIn` | `values: string[]` (tam sayı ID dizeleri) | Kullanıcı yazdıkça (300 ms debounce) `GET {lookup.url}?q=...` sorgusu atılır ve seçilen isimler önbelleklenir. |

### Genel Arama ve Yarış Koşulu (Race Condition) Koruması

- Üst arama kutusu yazma durduktan **~300 ms** sonra tetiklenir, sayfayı `1`'e sıfırlar ve backend'de `Searchable: true` olan tüm kolonlarda `tr_lower(...) LIKE tr_lower(...)` çalıştırır.
- Hızlı filtreleme veya sayfa geçişlerinde önceki bekleyen istekler `AbortController` ile iptal edilir; eski yanıt yeni sonucu asla ezmez.
- Satır verisi (`/query`), toplam sayı (`/count`) ve sekme sayıları (`/tab-counts`) birbirinden bağımsız paralel isteklerle çalışır; satırlar `COUNT(*)` bitmesini beklemeden ekrana çizilir.

### Sıralama ve Derin Sayfalama

- **Tekli sıralama:** Kolon başlığına tıklamak `asc -> desc -> yok` döngüsünde ilerler.
- **Çoklu sıralama:** `Shift + Tıklama` ile birden fazla kolona sırayla (1, 2, 3...) sıralama uygulanır.
- **Türkçe sıralama:** `ColType.Text` ve `ColType.List` kolonları otomatik olarak `COLLATE tr_icu` ile sıralanır.
- **Deterministik sayfalama:** Her sorgunun sonuna `id DESC` eklenir; sayfalar arasında aynı satırın iki kez görünmesi veya satır atlanması engellenir.
- **Derin sayfalama (`offset >= 5.000`):** Sunucu otomatik olarak `REPEATABLE READ` işlemine geçer; sonuç kümesinin ikinci yarısına atlandığında (ör. son sayfa) sıralamayı matematiksel tersine çevirip (`ASC/DESC` + `NULLS FIRST/LAST` + `id ASC`) deferred join (`WITH _ids AS (...) JOIN ...`) kullanır.

---

## 8. Üst Menü, Seçim ve Toplu İşlemler (Bulk Actions)

### Menü Öğe Tipleri (`GridConfig.menu`)

`menu` dizisi 3 tip öğe alabilir:
1. **Buton (`MenuButton`, `type?: 'button'`):**
   - `id`, `label`, `icon?`
   - `style?: 'primary' | 'secondary' | 'danger'` (varsayılan `'secondary'`)
   - `permission?: string` — Kullanıcının `roles` dizisinde yoksa buton gizlenir.
   - `selection?: 'none' | 'one' | 'atLeastOne'` (varsayılan `'atLeastOne'`) — Seçim kuralına uymadığında buton pasif (`disabled`) olur.
   - `isEnabled?: (ctx: MenuContext) => boolean` — Ek özel aktiflik kuralı (ör. `(ctx) => ctx.count <= 10_000`).
   - `confirm?: { title: string; message: (count: number) => string }` — İşlemden önce onay penceresi açar.
   - `form?: ({ ctx, submit, cancel }) => ReactNode` — İşlemden önce özel form modal'ı açar (`submit(values)` çağrıldığında değerler sunucuya veya `run` fonksiyonuna iletilir).
   - `action?: string` — `POST {baseUrl}/bulk/{action}` endpoint'ini otomatik çağırır.
   - `run?: (ctx: MenuContext & { values?: unknown }) => Promise<void> | void` — `action` verilmediğinde tamamen istemci tarafında özel işlem çalıştırır ve bitince tabloyu yeniler (`reload()`).
2. **Alt Menü (`MenuSubmenu`, `type: 'submenu'`):** `id`, `label`, `icon?`, `items: MenuItem[]`
3. **Ayırıcı (`MenuSeparator`, `type: 'separator'`):** Üst çubukta dikey, alt menüde yatay ayırıcı çizer.

### `MenuContext` İçeriği

`isEnabled`, `form` ve `run` fonksiyonlarına iletilen bağlam:

| Alan | Tip | Açıklama |
|---|---|---|
| `count` | `number` | Seçili toplam kayıt sayısı (tüm sayfalar dahil). |
| `mode` | `'ids' \| 'all'` | Tekil ID seçimi mi yoksa *"Filtreye uyan tümü"* modu mu? |
| `rows` | `Row[]` | Yalnızca şu an görünür sayfadaki seçili satır nesneleri. |
| `selectedIds` | `number[]` | `mode === 'ids'` iken tüm sayfalardan seçili sıralı ID listesi. |
| `excludedIds` | `number[]` | `mode === 'all'` iken kullanıcının seçimden çıkardığı ID listesi. |
| `selection` | `SelectionPayload` | Sunucuya doğrudan gönderilebilecek kanonik seçim yükü. |
| `query` | `GridQueryState` | Aktif arama, sekme, filtre, sıralama ve sayfa bilgisi. |

### Seçim Davranışı

- Satıra veya kutucuğa tıklamak seçimi açar/kapatır; `Shift + Tıklama` aynı sayfada aralık seçimi yapar.
- Seçim **sayfa geçişleri ve sıralama değişikliklerinde korunur**; arama, kolon filtresi veya sekme değiştiğinde güvenlik için sıfırlanır.
- Mevcut sayfadaki tüm satırlar seçildiğinde ve toplam kayıt sayfa boyutundan büyükse üstte banner çıkar: *"Filtreye uyan X kaydın tümü seçilsin mi? Tümünü seç"*. Bu modda tek tek satır çıkarabilirsiniz (`excludedIds`).
- `mode: 'ids'` ile en fazla **10.000** açık ID gönderilebilir; daha büyük seçimler için *"Tümünü seç"* (`allMatching`) kullanılmalıdır.

### Örnek 1: Form Destekli Toplu İşlem (`form` + `BindValues`)

Kullanıcıdan ek parametre alarak toplu güncelleme yapmak için (referans: `OrdersScreen.tsx` & `OrderGrid.cs`):

**Frontend (`GridConfig.menu`):**
```tsx
{
  id: 'set-priority',
  label: 'Öncelik değiştir…',
  permission: 'wms.operator',
  action: 'set-priority',
  form: ({ ctx, submit, cancel }) => (
    <PriorityBulkForm ctx={ctx} submit={submit} cancel={cancel} />
  ),
}
// Form içinde submit({ priority: 'Yüksek', note: 'Acil' }) çağrıldığında
// POST {baseUrl}/bulk/set-priority isteğinin body'sine "values": { ... } eklenir.
```

**Backend (`BulkEndpoints.Map`):**
```csharp
new BulkAction(
    Key: "set-priority",
    Role: "wms.operator",
    EligibleSql: "status NOT IN ('Sevk edildi','İptal')",
    SetSql: "priority = @v_priority, note = CASE WHEN @v_note <> '' THEN @v_note ELSE note END",
    BindValues: (values, prms) =>
    {
        if (values is not { ValueKind: JsonValueKind.Object } obj)
            throw new GridValidationException("Form değerleri gerekli");

        var priority = obj.TryGetProperty("priority", out var p) ? p.GetString() : null;
        if (priority is not ("Yüksek" or "Normal" or "Düşük"))
            throw new GridValidationException("Geçersiz öncelik");

        var note = obj.TryGetProperty("note", out var n) ? (n.GetString() ?? "").Trim() : "";
        prms.Add(new NpgsqlParameter("v_priority", priority));
        prms.Add(new NpgsqlParameter("v_note", note));
    })
```

### Yerleşik Güvenilirlik Mekanizmaları

1. **Kısmi Uygunluk Raporu:** `EligibleSql` koşuluna uymayan seçili kayıtlar güncellenmez; yanıt `{ selected, updated, failed }` olarak döner ve UI kullanıcıya örneğin `"48 kayıt güncellendi, 2 kayıt güncellenemedi"` mesajını gösterir.
2. **Sayı Değişikliği Koruması (`409 Conflict`):** `allMatching` modunda, kullanıcının seçim yaptığı andaki `expectedCount` ile sunucudaki güncel eşleşen kayıt sayısı uyuşmazsa sunucu güncelleme yapmadan `409 { error: "count-mismatch", expected, actual }` döner. UI kullanıcıya *"Seçtiğinizde X olan kayıt sayısı şimdi Y. Yine de devam edilsin mi?"* onay penceresini gösterir; onaylanırsa `confirmCountChange: true` ile aynı `idempotencyKey` tekrar gönderilir.
3. **Idempotency (Çift Çalıştırma Koruması):** Her toplu işlem isteği RFC 4122 UUID `idempotencyKey` taşır. Ağ kopması veya `5xx` yanıtında istemci aynı anahtarı korur; sunucu `pg_advisory_xact_lock` + `grid_idempotency` tablosuyla aynı anahtarla gelen tekrar isteklerde işlemi ikinci kez çalıştırmadan önceki JSON yanıtını döner.
4. **Büyük Veri Batching:** 50.000'den fazla satırı etkileyen `allMatching` güncellemeleri, tek transaction içinde deterministik `id` keyset sırasıyla **50.000'lik paketler** halinde (`CommandTimeout = 300s`) yürütülür.

---

## 9. Kolon Yönetimi, Kayıtlı Düzenler ve CSV Dışa Aktarma

### Kolon Yönetimi
- **Sürükle-Bırak Sıralama:** Herhangi bir kolon başlığını sürükleyip başka bir başlığın üzerine bırakabilirsiniz (`arrayMove` mantığıyla çalışır). Alternatif olarak alt çubuktaki **Kolonlar** panelinden yukarı/aşağı oklarla taşınabilir.
- **Genişlik Ayarı:** Kolon başlığının sağ kenarındaki tutamacı sürükleyin.
- **Göster / Gizle:** Alt çubuktaki **Kolonlar** panelinden kolonları açıp kapatabilirsiniz (`hideable: false` olanlar kapatılamaz).
- **Sola Sabitleme (Sticky Pinning):** Kolonlar panelindeki raptiye simgesiyle istediğiniz kolonları yatay kaydırmada solda sabit tutabilirsiniz (seçim kutusu her zaman en solda sabittir).

### Kullanıcı Düzeni Kaydetme (`/layout`)
- Alt çubuktaki **Düzeni kaydet** (`PUT /layout`) şu durumu kullanıcının JWT `sub` değeri ve `screenKey` altında PostgreSQL `grid_user_configs` tablosuna (en fazla 64 KB JSONB) kaydeder:
  ```json
  {
    "order": ["orderNo", "status", "customerId"],
    "widths": { "orderNo": 180 },
    "hidden": ["note"],
    "pinned": ["orderNo"],
    "sort": [{ "id": "orderDate", "dir": "desc" }],
    "filters": { "status": { "op": "in", "values": ["Bekliyor"] } },
    "pageSize": 50
  }
  ```
- **Varsayılana dön (`DELETE /layout`):** Kayıtlı düzeni siler; kolonları, filtreleri, sıralamayı ve sayfa boyutunu `GridConfig` varsayılanlarına döndürür.
- **Şema Evrimi Uyumluluğu (`mergeLayout`):**
  - Konfigürasyona sonradan yeni kolon eklendiğinde mevcut kullanıcıların kayıtlı düzeni bozulmaz, yeni kolon listenin sonuna eklenir (`defaultVisible: false` ise gizli başlar).
  - Konfigürasyondan kaldırılan kolonlar yükleme sırasında sessizce yok sayılır.
  - `hideable: false` yapılan bir kolon, eski kayıtta gizli olsa bile görünür açılır.

### Streaming CSV Dışa Aktarma (`POST /export`)
- Alt çubuktaki **Dışa aktar (CSV)** butonu iki kapsam sunar:
  1. **Seçili kayıtlar** (`scope: "selected"`) — aktif seçim varsa
  2. **Filtreye uyan tüm kayıtlar** (`scope: "filtered"`)
- Ekrandaki **görünür ve `exportable !== false` kolonları**, ekrandaki kolon sırası ve aktif sıralamayla aktarır (`displayField ?? id`).
- Sunucu veriyi PostgreSQL'den ileri yönlü (`DataReader`) doğrudan HTTP akışına yazar; 1 milyon satırı bellekte biriktirmez.
- **Excel Türkçe uyumluluğu:** UTF-8 BOM (`EF BB BF`) + `;` ayırıcı + `Europe/Istanbul` tarih/saat biçimi (`dd.MM.yyyy HH:mm`) + Türkçe sayı biçimi + `Evet/Hayır`.
- **Formül Enjeksiyonu Koruması:** `=`, `+`, `-`, `@`, `\t`, `\r` ile başlayan metin hücrelerinin başına otomatik `'` eklenir.
- İndirme sırasında alt çubukta aktarılan MB bilgisi ve **İptal** butonu görünür (istemci iptal ettiğinde sunucu sorgusu da `CancellationToken` ile durdurulur).

---

## 10. HTTP API Sözleşmesi ve Örnek İstekler

Kendi istemcinizi yazıyorsanız, Postman/curl ile test edecekseniz veya uyumlu başka bir backend yazıyorsanız her ekran `/api/grids/{screenKey}` altında şu sözleşmeyi sunar:

### 1. Oturum Açma ve Token Alma
```bash
TOKEN=$(curl -s -X POST http://localhost:5050/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"manager","password":"manager123"}' | jq -r .token)
```

### 2. Sayfalı Veri Sorgulama (`POST /query`)
```bash
curl -s -X POST http://localhost:5050/api/grids/orders/query \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "page": 1,
    "pageSize": 25,
    "sort": [{"field": "orderDate", "dir": "desc"}],
    "search": "İstanbul",
    "tab": "pending",
    "filters": [
      {"field": "channel", "op": "in", "values": ["Trendyol", "Hepsiburada"]},
      {"field": "quantity", "op": "gte", "value": "5"}
    ]
  }'
```
Yanıt (`200 OK`):
```json
{ "rows": [ { "id": 998123, "orderNo": "ORD-0998123", "..." : "..." } ], "page": 1, "pageSize": 25 }
```

### 3. Toplam Sayı (`POST /count`) ve Sekme Sayıları (`POST /tab-counts`)
```bash
# Toplam sayı (tab dahil)
curl -s -X POST http://localhost:5050/api/grids/orders/count \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"search":"İstanbul","tab":"pending","filters":[]}'
# -> {"total": 1248}

# Sekme sayıları (tab hariç tutulur)
curl -s -X POST http://localhost:5050/api/grids/orders/tab-counts \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"search":"İstanbul","filters":[]}'
# -> {"all": 5400, "pending": 1248, "processing": 910, "ready": 800, "shipped": 2100, "cancelled": 342}
```

### 4. Toplu İşlem (`POST /bulk/{action}`)
```bash
curl -s -X POST http://localhost:5050/api/grids/orders/bulk/set-priority \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "idempotencyKey": "550e8400-e29b-41d4-a716-446655440000",
    "confirmCountChange": false,
    "values": { "priority": "Yüksek", "note": "Acil kargo" },
    "selection": {
      "mode": "allMatching",
      "query": { "tab": "pending", "filters": [] },
      "excludedIds": [101, 205, 309],
      "expectedCount": 1245
    }
  }'
# -> {"selected": 1245, "updated": 1245, "failed": 0}
```

### 5. Satır İçi Güncelleme (`PATCH /{id}`)
```bash
curl -s -X PATCH http://localhost:5050/api/grids/orders/1001 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"field":"isGift","value":"true"}'
```

### 6. Düzen ve CSV Dışa Aktarma
- `GET /api/grids/{key}/layout` → `200 OK` (JSON) veya `404 Not Found` (kayıt yoksa)
- `PUT /api/grids/{key}/layout` → `204 No Content`
- `DELETE /api/grids/{key}/layout` → `204 No Content`
- `POST /api/grids/{key}/export` → `text/csv; charset=utf-8` akışı (`scope`, `selection?`, `query`, `columns: [{field, header}]`)

---

## 11. Klavye Kısayolları ve Erişilebilirlik

`DataGrid` WAI-ARIA `role="grid"` standartlarını destekler; hücre gezintisi React yeniden çizimi (re-render) tetiklemeden doğrudan DOM odak yönetimiyle çalışır:

| Kısayol | İşlev |
|---|---|
| `↑` / `↓` / `←` / `→` | Hücreler arası gezinme |
| `Home` / `End` | Bulunulan satırın ilk / son hücresine git |
| `Ctrl+Home` / `Cmd+Home` | Tablonun ilk satırının ilk hücresine git |
| `Ctrl+End` / `Cmd+End` | Tablonun son satırının son hücresine git |
| `Space` / `Shift+Space` | Hücre odaktayken satırı seç/kaldır (`Shift` ile aralık seçimi) |
| `Enter` | Hücre içindeki etkileşimli kontrolü (buton, link, checkbox, select) odakla/tetikle |
| `Escape` | Açık filtre popover'ını, alt menüyü veya modal pencereyi kapat |
| `Shift + Başlığa Tıkla` | Çoklu kolon sıralamasına kolon ekle / yön değiştir |
| Sayfa kutusu + `Enter` | Girilen sayfa numarasına doğrudan atla |

---

## 12. Veri Yükle Kancası ve Tema Özelleştirme

### "Veri Yükle" Butonuna Kendi Pencerenizi Bağlama

Alt çubuktaki **Veri yükle** butonu varsayılan olarak yerleşik bir bilgilendirme penceresi açar. Kendi içe aktarma (import) modal'ınızı açmak için `config.onUpload` verin:

```tsx
export function ShipmentsScreen({ authToken, roles }: Props) {
  const [importOpen, setImportOpen] = useState(false);
  const config = useMemo(() => ({ ...shipmentsConfig, onUpload: () => setImportOpen(true) }), []);
  return (
    <>
      <DataGrid config={config} authToken={authToken} roles={roles} />
      {importOpen && <MyImportModal onClose={() => setImportOpen(false)} />}
    </>
  );
}
```
> **Not:** `DataGrid` içindeki `useEffect`, `config` referansı değiştiğinde `/layout` isteğini yeniden tetikler. Bu yüzden `config` nesnesini bileşen dışında sabit tanımlayın veya yukarıdaki gibi `useMemo` ile sabitleyin.

### Tema Değişkenleri (`web/src/index.css`)

Data-Grid'in tüm görsel kimliği `:root` veya bileşeni saran herhangi bir kapsayıcı üzerinde ezilebilen 38 CSS özel değişkeniyle (token) yönetilir:

| Kategori | CSS Değişkenleri |
|---|---|
| **Tipografi ve Geometri** | `--grid-font-family`, `--grid-font-size`, `--grid-row-height`, `--grid-header-height`, `--grid-cell-px`, `--grid-toolbar-px`, `--grid-toolbar-py`, `--grid-radius`, `--grid-control-radius` |
| **Yüzey ve Kenarlıklar** | `--grid-surface`, `--grid-surface-subtle`, `--grid-header-bg`, `--grid-toolbar-bg`, `--grid-border`, `--grid-border-subtle`, `--grid-row-border`, `--grid-control-hover` |
| **Metin Renkleri** | `--grid-text`, `--grid-text-secondary`, `--grid-text-muted` |
| **Etkileşim ve Satır Durumları** | `--grid-accent`, `--grid-accent-fg`, `--grid-link`, `--grid-row-hover`, `--grid-row-selected`, `--grid-row-selected-hover`, `--grid-filter-active`, `--grid-focus-ring` |
| **Anlamsal Geri Bildirim** | `--grid-danger`, `--grid-danger-text`, `--grid-danger-bg`, `--grid-danger-border`, `--grid-warn-text`, `--grid-warn-bg`, `--grid-warn-border`, `--grid-success-text`, `--grid-success-bg`, `--grid-success-border` |

Örnek: Belirli bir ekranda daha sıkı satır yüksekliği ve farklı marka rengi kullanmak:

```css
.compact-grid {
  --grid-row-height: 26px;
  --grid-font-size: 11px;
  --grid-accent: #0f766e;
  --grid-toolbar-bg: #f0fdfa;
  --grid-row-selected: #ccfbf1;
}
```

---

## 13. Satır Açma ve Detay Paneli (`GridConfig.detail`)

Herhangi bir ekran, bileşen koduna dokunmadan yalnızca konfigürasyonla satır altı detay açma özelliğini etkinleştirebilir. `detail` tanımlanmayan ekranlarda (ör. Ürün Kataloğu) açma kolonu ve ok butonu hiç görünmez.

### Konfigürasyon (`RowDetailConfig`)

```tsx
export const ordersConfig: GridConfig = {
  screenKey: 'orders',
  baseUrl: '/api/grids/orders',
  editPermission: 'wms.operator', // Bu rol yoksa hücre içi dropdown ve checkbox pasif görünür
  detail: {
    url: (row) => `/api/grids/orders/${row.id}/detail`,
    isEmpty: (d) => !(d as OrderDetailPayload)?.items?.length,
    emptyText: 'Bu siparişe ait ürün satırı bulunamadı.',
    render: ({ data }) => <OrderDetailView data={data as OrderDetailPayload} />,
  },
  columns: [/* ... */],
};
```

- **Ayrı İstek ve İptal:** Detay verisi yalnızca satır açıldığında (`Authorization: Bearer` ile ayrı `GET` isteğiyle) yüklenir, liste sorgusuna eklenmez. Satır kapatıldığında veya sayfa/sıralama/arama/filtre/sekme/yenileme değiştiğinde süren istek `AbortController` ile iptal edilir ve açık satırlar kapanır.
- **Seçimden Bağımsız ve Çoklu Açma:** Checkbox yanındaki ok butonuna basmak satır seçimini ve seçili kayıt sayısını değiştirmez. Aynı anda birden fazla satır açık kalabilir.
- **Yatay Kaydırmada Sabit Genişlik:** Detay alanı `sticky left-0` ve tablonun görünen `clientWidth` genişliğiyle çizildiği için yatay kaydırmada yerinde kalır.
- **İzole Durumlar:** Yükleniyor, detay yok ve hata (*"Tekrar dene"* butonuyla) durumları yalnızca ilgili satırın detay alanında görünür; listenin geri kalanı kullanılabilir kalır.
- **Klavye ve Erişilebilirlik:** Ok butonu `aria-expanded` verir ve `Enter`/`Space` ile çalışır; detay içindeki kontrollere `Tab` ile ulaşılır; ok tuşlarıyla veri satırları arasında gezinme bozulmaz.
- **Düzen ve CSV:** Açık satırlar kullanıcı düzenine kaydedilmez ve CSV dışa aktarımına eklenmez.
- **Sunucu Yetkisi ve Tam Sayı Kolonları:** Detay servisi `GridAuth.RequireRole(http, Definition.ReadRole)` ile yetkiyi sunucuda doğrular. PostgreSQL'de `integer` (`int4`) olan kolonlarda `GridColumn` üzerinde `IsInteger: true` işaretlenerek histogram dostu doğal `int` parametre gönderilmesi sağlanır.

---

## 14. Sorun Giderme ve Sık Karşılaşılan Hatalar

| Belirti / Hata | Olası Sebep | Çözüm |
|---|---|---|
| `400 Geçersiz sıralama kolonu` veya `Geçersiz filtre kolonu` | Frontend `ColumnConfig.id` veya `sortField` değeri backend `GridDefinition.Columns` içindeki `Field` ile eşleşmiyor ya da `Sortable: false` / `Filterable: false`. | `GridDefinition.Columns` allowlist'ini kontrol edin; büyük/küçük harf (`camelCase`) birebir aynı olmalıdır. |
| `400 Sayfa boyutu 10, 25, 50 veya 100 olmalı` | Sunucuya izinli liste dışında bir `pageSize` gönderildi. | `defaultPageSize` yalnızca `10`, `25`, `50` veya `100` olabilir. |
| `401 Oturum gerekli` | `authToken` geçilmedi, süresi doldu (varsayılan 8 saat) veya `Authorization: Bearer` başlığı eksik. | `POST /api/auth/login` ile yeni token alın ve `<DataGrid authToken={token} />` olarak iletin. |
| `403 Bu işlem için yetkiniz yok` | Kullanıcının JWT `roles` claim'inde gerekli rol (`ReadRole`, `ExportRole`, `BulkAction.Role` veya `PATCH` için `wms.operator`) yok. | Doğru rollere sahip kullanıcıyla oturum açın; `X-Roles` header'ı göndererek yetki verilemez. |
| Satır içi checkbox/dropdown değişince eski haline dönüyor | Backend `MapPatch("/{id:long}")` tanımlı değil, alan allowlist'te değil veya kullanıcıda `wms.operator` rolü yok. | `OrderGrid.cs` / `ProductGrid.cs` örneğindeki gibi `MapPatch` ekleyin ve toast hata mesajını inceleyin. |
| Toplu işlemde `409 count-mismatch` penceresi çıkıyor | `allMatching` modunda seçim anından bu yana başka bir işlem/kullanıcı eşleşen kayıt sayısını değiştirdi. | Bu beklenen bir güvenlik korumasıdır. Kullanıcı "Devam et" dediğinde `confirmCountChange: true` ile devam edilir. |
| Kullanıcı değiştirilince eski kullanıcının düzeni ekranda kalıyor | `<DataGrid />` aynı React instance'ı ile mount kalmış olabilir. | `<DataGrid key={session.user} ... />` şeklinde `key` verin. |
| Yeni eklenen 1M+ satırlık ekranda sorgular yavaş | Sıralama indeksinde `NULLS LAST, id DESC` eksik veya `Searchable` kolonlarda `gin (tr_lower(col) gin_trgm_ops)` indeksi yok. | [Adım 1](#adım-1-veritabanı-tablosu-ve-indeksler) indeks şablonlarını uygulayın ve `ANALYZE tablo_adi;` çalıştırın. |
| `config` her render'da değişiyor ve `/layout` tekrar tekrar atılıyor | `config` nesnesi bileşen içinde `useMemo` olmadan yeniden oluşturuluyor. | `GridConfig` nesnesini modül seviyesinde (`export const ...`) tanımlayın veya `useMemo` ile sarmalayın. |
