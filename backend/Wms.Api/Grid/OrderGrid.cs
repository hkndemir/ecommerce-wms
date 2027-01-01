using System.Text.Json;
using Npgsql;

namespace Wms.Api.Grid;

/// <summary>Primary demo screen (Orders) configured over the shared Grid engine.</summary>
public static class OrderGrid
{
    public sealed record CellPatch(string Field, string Value);
    public sealed record OrderDetailItem(string Sku, string ProductName, int Quantity);

    private static readonly string[] DetailAdjectives =
        ["Kablosuz", "Akıllı", "Ergonomik", "Profesyonel", "Taşınabilir", "İnce", "Işıklı", "Mekanik", "Katlanabilir", "Hızlı"];
    private static readonly string[] DetailNouns =
        ["Kulaklık", "Klavye", "Şarj Kablosu", "Termos", "Web Kamerası", "Monitör Standı", "Güç Kaynağı", "Masa Lambası", "Sırt Çantası", "Hoparlör"];
    private static readonly string[] DetailPrefixes = ["ELK", "AKS", "EVY", "OFS", "OYN", "SES", "AYD", "GYB"];

    public static readonly GridDefinition Definition = new(
        Key: "orders",
        Table: "orders",
        IdColumn: "id",
        Columns:
        [
            new("id", "id", ColType.Number, Filterable: false),
            new("orderNo", "order_no", ColType.Text, Searchable: true),
            new("channelOrderNo", "channel_order_no", ColType.Text, Searchable: true),
            new("workOrderNo", "work_order_no", ColType.Text, Searchable: true),
            new("orderDate", "order_date", ColType.Date),
            new("createdAt", "created_at", ColType.Date),
            new("customerId", "customer_id", ColType.Lookup, Sortable: false),
            new("customerName", "customer_name", ColType.Text, Searchable: true),
            new("channel", "channel", ColType.List),
            new("carrier", "carrier", ColType.List),
            new("priority", "priority", ColType.List),
            new("status", "status", ColType.List),
            new("lineCount", "line_count", ColType.Number, IsInteger: true),
            new("quantity", "quantity", ColType.Number, IsInteger: true),
            new("progressPct", "progress_pct", ColType.Number, IsInteger: true),
            new("progressLabel", "progress_label", ColType.Text, Filterable: false, Sortable: false),
            new("cutoffAt", "cutoff_at", ColType.Date),
            new("orderType", "order_type", ColType.List),
            new("isGift", "is_gift", ColType.Bool),
            new("note", "note", ColType.Text),
        ],
        Tabs:
        [
            new("all", "TRUE"),
            new("pending", "status IN ('Bekliyor','Tahsis edildi')"),
            new("processing", "status IN ('İşlemde','Stok yetersiz')"),
            new("ready", "status IN ('Paketlendi','Sevke hazır','Yüklendi')"),
            new("shipped", "status = 'Sevk edildi'"),
            new("cancelled", "status = 'İptal'"),
        ]);

    public static void MapOrderGrid(this IEndpointRouteBuilder app, NpgsqlDataSource ds)
    {
        var g = app.MapGroup("/api/grids/orders").WithTags("Orders Grid");
        GridEndpoints.Map(g, Definition, ds);
        LayoutAndExport.Map(g, Definition, ds);
        BulkEndpoints.Map(g, Definition, ds,
        [
            new BulkAction("reserve", "wms.operator", "status = 'Bekliyor'", "status = 'Tahsis edildi'"),
            new BulkAction("create-workorder", "wms.operator", "status = 'Tahsis edildi' AND work_order_no IS NULL",
                "status = 'İşlemde', work_order_no = 'WO-' || lpad(id::text, 7, '0')"),
            new BulkAction("set-priority", "wms.operator", "status NOT IN ('Sevk edildi','İptal')",
                "priority = @v_priority, note = CASE WHEN @v_note <> '' THEN @v_note ELSE note END",
                BindSetPriorityValues),
            new BulkAction("cancel", "wms.manager", "status NOT IN ('Sevk edildi','İptal')",
                "status = 'İptal', progress_pct = 0, progress_label = 'Başlamadı'"),
        ]);

        // Inline single-cell update restricted to an explicit allowlist of editable fields
        g.MapPatch("/{id:long}", async (long id, CellPatch p, HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireRole(http, "wms.operator") is { } authErr) return authErr;
            await using var cmd = ds.CreateCommand();
            switch (p.Field)
            {
                case "priority" when p.Value is "Yüksek" or "Normal" or "Düşük":
                    cmd.CommandText = "UPDATE orders SET priority = @v WHERE id = @id";
                    cmd.Parameters.AddWithValue("v", p.Value);
                    break;
                case "isGift" when p.Value is "true" or "false":
                    cmd.CommandText = "UPDATE orders SET is_gift = @v WHERE id = @id";
                    cmd.Parameters.AddWithValue("v", p.Value == "true");
                    break;
                default:
                    return Results.BadRequest(new { error = "Bu alan düzenlenemez veya değer geçersiz" });
            }
            cmd.Parameters.AddWithValue("id", id);
            return await cmd.ExecuteNonQueryAsync(ct) == 1 ? Results.Ok() : Results.NotFound(new { error = "Kayıt bulunamadı" });
        });

        // Server-side customer lookup with Turkish case-insensitive matching
        g.MapGet("/lookups/customers", async (string? q, int? take, HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireRole(http, Definition.ReadRole) is { } authErr) return authErr;
            await using var cmd = ds.CreateCommand(
                "SELECT id, name FROM customers WHERE @q = '' OR tr_lower(name) LIKE tr_lower(@pat) ORDER BY name COLLATE tr_icu LIMIT @take");
            var term = (q ?? "").Trim();
            cmd.Parameters.AddWithValue("q", term);
            cmd.Parameters.AddWithValue("pat", "%" + term.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%");
            cmd.Parameters.AddWithValue("take", Math.Clamp(take ?? 20, 1, 50));
            var list = new List<object>();
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct)) list.Add(new { id = r.GetInt32(0), name = r.GetString(1) });
            return Results.Ok(list);
        });

        // Order row detail endpoint: single PK lookup (< 1 ms) with server-side JWT authorization
        g.MapGet("/{id:long}/detail", async (long id, HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireRole(http, Definition.ReadRole) is { } authErr) return authErr;
            await using var cmd = ds.CreateCommand("SELECT order_no, line_count, quantity FROM orders WHERE id = @id");
            cmd.Parameters.AddWithValue("id", id);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            if (!await r.ReadAsync(ct)) return Results.NotFound(new { error = "Sipariş bulunamadı" });
            var orderNo = r.GetString(0);
            var lineCount = r.GetInt32(1);
            var totalQty = r.GetInt32(2);
            var items = BuildOrderDetailItems(id, lineCount, totalQty);
            return Results.Ok(new { orderId = id, orderNo, lineCount, totalQuantity = totalQty, items });
        });
    }

    /// <summary>Deterministically generates order line items whose count equals lineCount and quantity sum equals totalQuantity.</summary>
    public static List<OrderDetailItem> BuildOrderDetailItems(long orderId, int lineCount, int totalQuantity)
    {
        if (lineCount <= 0) return [];
        int baseQty = totalQuantity / lineCount;
        int rem = totalQuantity % lineCount;
        var items = new List<OrderDetailItem>(lineCount);
        for (int i = 0; i < lineCount; i++)
        {
            long seed = Math.Abs(orderId * 31L + i * 17L);
            var prefix = DetailPrefixes[(int)(seed % DetailPrefixes.Length)];
            var skuNum = (int)(100000 + (seed * 7919L) % 899999);
            var adj = DetailAdjectives[(int)((seed / 7) % DetailAdjectives.Length)];
            var noun = DetailNouns[(int)((seed / 13) % DetailNouns.Length)];
            var qty = baseQty + (i < rem ? 1 : 0);
            items.Add(new OrderDetailItem($"{prefix}-{skuNum}", $"{adj} {noun}", qty));
        }
        return items;
    }

    public static void BindSetPriorityValues(JsonElement? values, List<NpgsqlParameter> prms)
    {
        if (values is not { ValueKind: JsonValueKind.Object } obj)
            throw new GridValidationException("Form değerleri gerekli");
        var priority = obj.TryGetProperty("priority", out var pEl) && pEl.ValueKind == JsonValueKind.String ? pEl.GetString() : null;
        if (priority is not ("Yüksek" or "Normal" or "Düşük"))
            throw new GridValidationException("Geçerli bir öncelik seçin (Yüksek, Normal, Düşük)");
        var note = obj.TryGetProperty("note", out var nEl) && nEl.ValueKind == JsonValueKind.String ? (nEl.GetString() ?? "").Trim() : "";
        if (note.Length > 500)
            throw new GridValidationException("Not en fazla 500 karakter olabilir");
        prms.Add(new NpgsqlParameter("v_priority", priority));
        prms.Add(new NpgsqlParameter("v_note", note));
    }
}
