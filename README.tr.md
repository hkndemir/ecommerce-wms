# Yeniden Kullanılabilir Sunucu Taraflı Data-Grid Bileşeni

> **For English documentation:** [README.md](README.md)

**React 19 + TypeScript**, **ASP.NET Core (.NET 10)** ve **PostgreSQL 16** ile geliştirilmiş, tüm liste ekranlarında kullanılabilen tek ve yeniden kullanılabilir Data-Grid bileşeni. Yeni bir liste ekranı, bileşen kodu değiştirilmeden yalnızca deklaratif konfigürasyonla (kolonlar, üst menü, sekmeler, veri kaynağı) kurulur.

Listeleme, arama, filtreleme, sıralama, sayım, toplu işlem ve akış (streaming) CSV dışa aktarma işlemlerinin tamamı sunucuda, **1.000.000 kayıtlı gerçek PostgreSQL tabloları** üzerinde çalışır.

---

## Dokümantasyon Dizini

| Doküman | Türkçe | English |
|---|---|---|
| Genel Bakış, Mimari ve Hızlı Başlangıç | [README.tr.md](README.tr.md) | [README.md](README.md) |
| Kullanım Kılavuzu (Ekran, Kolon, Hücre, Menü) | [docs/USAGE_GUIDE.tr.md](docs/USAGE_GUIDE.tr.md) | [docs/USAGE_GUIDE.md](docs/USAGE_GUIDE.md) |
| Performans Ölçüm Sonuçları (1M Kayıt, p95 & Render) | [docs/PERFORMANCE.md](docs/PERFORMANCE.md) | [docs/PERFORMANCE.md](docs/PERFORMANCE.md) |
| Kullanılan Kütüphaneler ve Lisansları | [docs/LIBRARIES.md](docs/LIBRARIES.md) | [docs/LIBRARIES.md](docs/LIBRARIES.md) |

---

## Temel Özellikler

- **Sunucu Taraflı Veri Motoru (1M+ kayıt):** Tarayıcıya yalnızca aktif sayfaya ait veriler (10, 25, 50 veya 100 kayıt; sunucu 100 üstünü reddeder) gelir.
- **Deterministik Çoklu Sıralama:** Başlığa tıklama `artan -> azalan -> sırasız` döngüsüyle çalışır; `Shift + tıklama` çoklu kolon sıralaması ekler. Eşit değerlerde sayfalar arasında kayıt tekrarı veya atlanması olmaması için her sıralamanın sonuna benzersiz ID (`id DESC`) eklenir.
- **Türkçe Uyumu:** Büyük/küçük harfe duyarsız arama, `tr_lower()` fonksiyonu ve `pg_trgm` GIN index'leri ile `İ/i` ve `I/ı` eşleşmesini doğru yapar. Sıralama PostgreSQL ICU `tr-TR` collation (`tr_icu`) kullanır.
- **Tip Bazlı Kolon Filtreleri:** Metin (`içerir`, `içermez`, `eşittir`, `ile başlar`, `ile biter`, `boş`, `dolu`), Sayı (`=`, `≠`, `>`, `≥`, `<`, `≤`, `arasında`, `boş`, `dolu`), Tarih/Tarih-Saat (`bugün`, `dün`, `son 7 gün`, `son 30 gün`, `bu ay`, `önce`, `sonra`, `arasında`, `boş`, `dolu`), Liste (çoklu seçim + hariç tut), Evet/Hayır (`tümü`, `evet`, `hayır`) ve sunucudan aramalı Lookup.
- **Yarış Durumu ve Paralel Sayım:** Genel arama ~300 ms debounce ile çalışır. Yeni istek çıkınca eskisi `AbortController` ile iptal edilir. Toplam kayıt sayısı ayrı istekle paralel gelir, satırların görünmesini bekletmez.
- **Hücre İçerikleri ve Güvenlik:** Hazır tipler (`text`, `number`, `date`, `datetime`, `link`, `badge`, `checkbox`, `dropdown`, `button`, `icon`, `progress`, `twoLine`) ve dışarıdan herhangi bir React bileşeni için `custom`. Hücre içi kontroller satır seçimini tetiklemez, değişiklik sunucuya `PATCH` ile kaydedilir, hata olursa eski değere döner. Tüm metinler React metin düğümü olarak basılır (XSS koruması).
- **Ölçeklenebilir Satır Seçimi ve Toplu İşlemler:** Sayfa checkbox'ı, `Shift + tıklama` ile aralık seçimi ve sayfa seçilince çıkan *"Filtreye uyan N kaydın tümü seçilsin mi?"* önerisi. Tümünü seç durumunda ID listesi taşınmaz; `{ mode: "allMatching", query, excludedIds, expectedCount }` gönderilir. Sunucu işlem anında `expectedCount` farkı varsa `409` döner (yeniden onay), `X-Roles` ile yetkiyi doğrular (`403`) ve PostgreSQL advisory lock + `idempotencyKey` ile çift işlemi engeller.
- **Kolon Yönetimi ve Kullanıcı Konfigürasyonu:** Sürükleyerek kolon sırası ve genişlik değiştirme, göster/gizle paneli, sola sabitleme (`sticky`), kullanıcı (`X-User`) ve ekran bazında sunucuda düzen saklama ve *"Varsayılana dön"*. Sonradan eklenen kolonlar sona eklenir, kaldırılan kolonlar yok sayılır.
- **Akış (Streaming) CSV Dışa Aktarma:** Seçili kayıtlar veya filtreye uyan tüm kayıtlar, ekrandaki kolon sırası ve sıralamayla bellekte toplanmadan akışla üretilir. İşlem sürerken ekran kullanılabilir ve iptal edilebilir. UTF-8 BOM + `;` ayraç kullanılır ve `=`, `+`, `-`, `@` ile başlayan metinler formül enjeksiyonuna karşı kaçırılır.
- **Konfigürasyonla Kurulmuş İki Demo Ekranı:**
  1. **Siparişler (`orders`, 1.000.000 kayıt):** Örnek görsele uygun ana demo ekranı.
  2. **Ürün Kataloğu (`catalog-products`, 1.000.000 kayıt):** Bileşen kodu değiştirilmeden farklı kolonlar, sekmeler, özel React hücresi ve toplu işlemlerle kurulmuş ikinci demo ekranı.

---

## Hızlı Başlangıç

### Seçenek A: Docker Compose (Tek Komut)
> Not: İlk açılışta PostgreSQL `db/001..003*.sql` script'lerini otomatik çalıştırarak iki 1M kayıtlık tabloyu üretir (~45–60 sn).

```bash
docker compose up --build
```
- Web Arayüzü: `http://localhost:5173`
- API & OpenAPI Scalar Arayüzü: `http://localhost:5050/scalar/v1`

*(Not: Testlerin çalıştırıldığı yerel makinede Docker kurulu olmadığı için `docker-compose.yml` ve Dockerfile'lar çalışmaya hazır şekilde statik olarak hazırlanmıştır; tüm testler ve performans ölçümleri yerel PostgreSQL 16 + .NET 10 + Vite üzerinde doğrudan çalıştırılmıştır.)*

### Seçenek B: Yerel Kurulum (PostgreSQL 16 + .NET 10 + Node 20+)

1. **Şema ve 1M sentetik verileri oluşturun:**
   ```bash
   psql -d ecommerce_wms -v ON_ERROR_STOP=1 -f db/001_orders_schema.sql
   psql -d ecommerce_wms -v ON_ERROR_STOP=1 -f db/002_seed_orders.sql
   psql -d ecommerce_wms -v ON_ERROR_STOP=1 -f db/003_catalog_products.sql
   ```
   *(Veritabanı adı veya kullanıcı farklıysa `backend/Wms.Api/appsettings.json` bağlantı dizisini güncelleyin.)*

2. **API sunucusunu başlatın:**
   ```bash
   dotnet run --project backend/Wms.Api --urls http://localhost:5050
   ```

3. **React web arayüzünü başlatın:**
   ```bash
   npm install --prefix web
   npm run dev --prefix web
   ```
   Tarayıcıda `http://localhost:5173` adresini açın.

---

## Testleri ve Performans Ölçümlerini Çalıştırma

```bash
# Backend birim testleri (xUnit — 12 test)
dotnet test backend/Wms.Api.Tests

# Frontend birim, E2E bileşen, XSS ve 100x20 render testi (Vitest — 7 test)
npm test --prefix web

# Entegrasyon ve kabul testleri (API :5050 üzerinde çalışırken)
python3 tests/integration/test_acceptance.py
python3 tests/integration/test_layout_export.py
python3 tests/integration/test_bulk.py

# 1M kayıt p50/p95/max sunucu performans ölçümü
python3 scripts/perf_p95.py
```

---

## API Referansı (Her Grid Ekranı İçin)

`/api/grids/{screenKey}` altında sunulan ortak servisler:

| Metot ve Yol | Açıklama |
|---|---|
| `POST /query` | Sayfalı, sıralı ve filtreli satırlar (`pageSize ∈ {10,25,50,100}`). |
| `POST /count` | Arama, filtre ve aktif sekmeye uyan toplam kayıt sayısı. |
| `POST /tab-counts` | Arama ve kolon filtrelerine uyan sekme bazlı sayılar. |
| `POST /bulk/{action}` | Idempotent toplu işlem (`ids` veya `allMatching + excludedIds + expectedCount`). `X-Roles` yetki kontrolü (`403`) ve sayı uyuşmazlığı kontrolü (`409`). |
| `PATCH /{id}` | İzinli listedeki alanlar için hücre içi güncelleme. |
| `GET / PUT / DELETE /layout` | Kullanıcı (`X-User`) ve ekran bazlı düzen okuma, kaydetme ve sıfırlama. |
| `POST /export` | Akış (streaming) CSV dışa aktarma (`selected` veya `filtered`, UTF-8 BOM + `;`). |
| `GET /lookups/{name}?q=` | Lookup kolonları için sunucuda arama (örn. `/orders/lookups/customers`). |

---

## Kabul Kriterleri Kontrol Listesi

| Kriter | Durum | Doğrulama |
|---|---|---|
| Performans hedefleri 1.000.000 kayıtla sağlanıyor | GEÇTİ | [docs/PERFORMANCE.md](docs/PERFORMANCE.md) (`perf_p95.py` + `DataGrid.test.tsx`) |
| Art arda sayfalarda kayıt tekrarı veya atlanması yok | GEÇTİ | `test_acceptance.py` (`ORDER BY ..., id DESC`) |
| Yalnızca başka sayfada bulunan kayıt arama ve filtreyle bulunuyor | GEÇTİ | `test_acceptance.py` (sayfa 10.000 → sayfa 1) |
| "Tümünü seç", 3 kaydı çıkar, durumu değiştir: tam doğru kayıtlar güncelleniyor | GEÇTİ | `test_bulk.py` |
| Kaydedilen düzen farklı tarayıcıda aynı geliyor | GEÇTİ | `test_layout_export.py` (sunucuda `X-User` + `screen_key`) |
| `"İstanbul"` / `"istanbul"` ve `"ISPARTA"` / `"ısparta"` aramaları doğru | GEÇTİ | `test_acceptance.py` (`tr_lower()` + `pg_trgm`) |
| CSV dışa aktarma gridde görüntülenen sayıdaki satırı bozmadan aktarıyor | GEÇTİ | `test_layout_export.py` + 1M akış testi (1,46 sn, sabit RSS) |
| İkinci demo ekranı bileşen kodu değişmeden çalışıyor | GEÇTİ | `ProductCatalogScreen.tsx` + `test_acceptance.py` (1M kayıt) |
