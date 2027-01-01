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
- **Türkçe Uyumu:** Büyük/küçük harfe duyarsız arama, `tr_lower()` fonksiyonu ve `pg_trgm` GIN index'leri ile `İ/i` ve `I/ı` eşleşmesini doğru yapar. Hem metin hem liste kolonlarında sıralama PostgreSQL ICU `tr-TR` collation (`tr_icu`) kullanır; sayı filtreleri Türkçe virgüllü ondalık (`100,50`, `1.250,50`), noktalı binlik (`1.250`, `1.000.000`) ve noktalı ondalık (`100.50`, `0.125`) yazımları doğru ayrıştırır; tam sayı kolonlara doğal `int4` parametre bağlar.
- **Derin Sayfalama ve Index Hizalaması:** Tüm `DESC` index'leri `DESC NULLS LAST, id DESC` olarak hizalanmıştır (ilk yükleme ~2 ms p95). Derin sayfalarda (`offset >= 5.000`) `REPEATABLE READ` anlık görüntüsü içinde ters-sıra (flip-sort) + deferred join uygulanır; son sayfaya atlama tüm kolonlarda 1 sn altındadır.
- **Tip Bazlı Kolon Filtreleri:** Metin, Sayı, Tarih/Tarih-Saat (değer girilmeden erken istek atmaz), Liste, Evet/Hayır ve sunucudan aramalı Lookup. Filtre pencereleri `document.body`'ye portal edilip ekran kenarlarına sıkıştırılır ve açılınca odak yönetimi (`Tab` döngüsü + `Escape` ile butona dönüş) sağlar.
- **Yarış Durumu ve Paralel Sayım:** Genel arama ~300 ms debounce ile çalışır. Yeni istek çıkınca eskisi `AbortController` ile iptal edilir. Toplam kayıt sayısı ayrı istekle paralel gelir, satırların görünmesini bekletmez.
- **Hücre İçerikleri, Satır Detayı, Erişilebilirlik ve Tema:** Hazır tipler ve dışarıdan herhangi bir React bileşeni için `custom` desteği. Hücre içi kontroller `editPermission` yetkisine uyar (İzleyici rolünde pasiftir), vurgu renklerini (`text-inherit`) korur, satır seçimini tetiklemez, hata olursa geri alınır. Konfigürasyonla açılan satır altı detay paneli (`GridConfig.detail`) yalnızca satır açıldığında ayrı istekle yüklenir, kapanınca `AbortController` ile iptal edilir, yatay kaydırmada sabit genişlikte kalır, seçim/düzen/CSV'yi etkilemez. WAI-ARIA ok tuşlarıyla hücre gezinme (`Arrow`, `Home`/`End`, `Space`, `Enter`) ve 38 `--grid-*` CSS tema değişkeni içerir.
- **Sunucu İmzalı JWT Yetkilendirme ve Ölçeklenebilir Toplu İşlemler:** Kimlik ve roller tüm okuma, detay, düzen, CSV dışa aktarma, hücre düzenleme ve toplu işlem uçlarında yalnızca sunucu imzalı HS256 `Bearer` JWT token'dan doğrulanır (`POST /api/auth/login`, `GET /api/auth/me`); `X-Roles` / `X-User` yok sayılır ve `Development` dışı ortamlarda `Auth:SigningKey` zorunludur. Toplu işlemler formlu değerleri (`BulkRequest.Values`), sayfalar arası `MenuContext`'i, `expectedCount` (`409`) kontrolünü, ağ/`4xx`/`5xx` hatalarında anahtar koruyan tekrar gönderim mekanizmasını ve 50.000'lik PK keyset parçalı güncellemeyi (`CommandTimeout = 300s`) destekler.
- **Kolon Yönetimi ve Kullanıcı Konfigürasyonu:** `arrayMove` sürükle-bırak kolon sıralama, genişlik değiştirme, göster/gizle paneli, sola sabitleme (`sticky`), doğrulanmış JWT `sub` kullanıcısı ve ekran bazında sunucuda düzen saklama ve *"Varsayılana dön"*.
- **Akış (Streaming) CSV Dışa Aktarma:** Seçili veya filtrelenmiş kayıtlar, ekrandaki kolon sırası, sıralama ve `Europe/Istanbul` saatleriyle bellekte toplanmadan akışla üretilir; UTF-8 BOM + `;` ayraç ve formül enjeksiyon koruması (`=`, `+`, `-`, `@`) içerir.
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
# Backend birim testleri (xUnit — 46 test)
dotnet test backend/Wms.Api.Tests

# Frontend birim, bileşen, XSS ve 100x20 render testi (Vitest — 21 test)
npm test --prefix web

# Entegrasyon ve kabul testleri (API :5050 üzerinde çalışırken)
python3 tests/integration/test_acceptance.py
python3 tests/integration/test_layout_export.py
python3 tests/integration/test_bulk.py

# Gerçek headless Chrome uçtan uca (E2E) testleri (API :5050 ve Web :5173 çalışırken)
node tests/e2e/run_e2e.mjs

# 1M kayıt p50/p95/max + eşzamanlı sunucu performans ölçümü
python3 scripts/perf_p95.py
```

---

## API Referansı (Her Grid Ekranı İçin)

`/api/grids/{screenKey}` altında sunulan ortak servisler:

| Metot ve Yol | Açıklama |
|---|---|
| `POST /api/auth/login` | Sunucu imzalı HS256 JWT `Bearer` token üretir (`manager`, `operator`, `viewer`, `guest`). |
| `GET /api/auth/me` | Aktif `Bearer` token'dan doğrulanmış kullanıcı ve rolleri döner. |
| `POST /query` | Sayfalı, sıralı ve filtreli satırlar (`pageSize ∈ {10,25,50,100}`). `wms.viewer` gerektirir. |
| `POST /count` | Arama, filtre ve aktif sekmeye uyan toplam kayıt sayısı. `wms.viewer` gerektirir. |
| `POST /tab-counts` | Arama ve kolon filtrelerine uyan sekme bazlı sayılar. `wms.viewer` gerektirir. |
| `POST /bulk/{action}` | Idempotent, formlu ve parçalı toplu işlem (`ids` veya `allMatching + excludedIds + expectedCount + values`). JWT rol kontrolü (`401`/`403`) ve sayı uyuşmazlığı kontrolü (`409`). |
| `PATCH /{id}` | İzinli listedeki alanlar için hücre içi güncelleme. `wms.operator` gerektirir. |
| `GET / PUT / DELETE /layout` | Doğrulanmış JWT kullanıcısı (`sub`) ve ekran bazlı düzen okuma, kaydetme ve sıfırlama. `wms.viewer` gerektirir. |
| `POST /export` | Akış (streaming) CSV dışa aktarma (`selected` veya `filtered`, UTF-8 BOM + `;`, `Europe/Istanbul` saatleri). `wms.viewer` gerektirir. |
| `GET /{id}/detail` | Satır açıldığında yüklenen detay servisi (Siparişler demosu: siparişteki satır sayısı ve toplam adetle uyumlu SKU/ürün satırları). `wms.viewer` gerektirir. |
| `GET /lookups/{name}?q=` | Lookup kolonları için sunucuda arama. `wms.viewer` gerektirir. |

---

## Kabul Kriterleri Kontrol Listesi

| Kriter | Durum | Doğrulama |
|---|---|---|
| Performans hedefleri 1.000.000 kayıtla sağlanıyor | GEÇTİ | [docs/PERFORMANCE.md](docs/PERFORMANCE.md) (`perf_p95.py` + `DataGrid.test.tsx`) |
| Art arda sayfalarda kayıt tekrarı veya atlanması yok | GEÇTİ | `test_acceptance.py` (`ORDER BY ..., id DESC`) |
| Yalnızca başka sayfada bulunan kayıt arama ve filtreyle bulunuyor | GEÇTİ | `test_acceptance.py` (sayfa 10.000 → sayfa 1) |
| "Tümünü seç", 3 kaydı çıkar, durumu değiştir: tam doğru kayıtlar güncelleniyor | GEÇTİ | `test_bulk.py` |
| Kaydedilen düzen farklı tarayıcıda aynı geliyor | GEÇTİ | `test_layout_export.py` + `tests/e2e/run_e2e.mjs` (sunucuda JWT `sub` + `screen_key`) |
| `"İstanbul"` / `"istanbul"` ve `"ISPARTA"` / `"ısparta"` aramaları doğru | GEÇTİ | `test_acceptance.py` (`tr_lower()` + `pg_trgm`) |
| CSV dışa aktarma gridde görüntülenen sayıdaki satırı bozmadan aktarıyor | GEÇTİ | `test_layout_export.py` + 1M akış testi (1,46 sn, sabit RSS) |
| İkinci demo ekranı bileşen kodu değişmeden çalışıyor | GEÇTİ | `ProductCatalogScreen.tsx` + `test_acceptance.py` + `run_e2e.mjs` (1M kayıt, detay konfigürasyonla kapalı) |
| Satır açma ve detay (ayrı istek, izole hata/tekrar dene, klavye, seçimden bağımsız) | GEÇTİ | `OrderGrid.cs` (`1,3 ms p95`) + `DataGrid.test.tsx` + `test_acceptance.py` + `run_e2e.mjs` |
