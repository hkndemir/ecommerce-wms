using Npgsql;

namespace Wms.Api.Grid;

/// <summary>Second demo screen (Product Catalog): reuses the shared Grid engine via configuration only.</summary>
public static class ProductGrid
{
    public sealed record CellPatch(string Field, string Value);

    public static readonly GridDefinition Definition = new(
        Key: "catalog-products",
        Table: "catalog_products",
        IdColumn: "id",
        Columns:
        [
            new("id", "id", ColType.Number, Filterable: false),
            new("sku", "sku", ColType.Text, Searchable: true),
            new("barcode", "barcode", ColType.Text, Searchable: true),
            new("name", "name", ColType.Text, Searchable: true),
            new("brand", "brand", ColType.List),
            new("category", "category", ColType.List),
            new("unitPrice", "unit_price", ColType.Number),
            new("stockQty", "stock_qty", ColType.Number),
            new("minStock", "min_stock", ColType.Number),
            new("stockStatus", "stock_status", ColType.List),
            new("isActive", "is_active", ColType.Bool),
            new("updatedAt", "updated_at", ColType.Date),
        ],
        Tabs:
        [
            new("all", "TRUE"),
            new("active", "is_active = TRUE"),
            new("critical", "stock_status = 'Kritik'"),
            new("out", "stock_status = 'Tükendi'"),
            new("inactive", "is_active = FALSE"),
        ]);

    public static void MapProductGrid(this IEndpointRouteBuilder app, NpgsqlDataSource ds)
    {
        var g = app.MapGroup("/api/grids/catalog-products").WithTags("Product Catalog Grid");
        GridEndpoints.Map(g, Definition, ds);
        LayoutAndExport.Map(g, Definition, ds);
        BulkEndpoints.Map(g, Definition, ds,
        [
            new BulkAction("activate", "wms.operator", "is_active = FALSE", "is_active = TRUE, updated_at = now()"),
            new BulkAction("deactivate", "wms.manager", "is_active = TRUE", "is_active = FALSE, updated_at = now()"),
            new BulkAction("price-up-5", "wms.manager", "is_active = TRUE", "unit_price = round(unit_price * 1.05, 2), updated_at = now()"),
        ]);

        g.MapPatch("/{id:long}", async (long id, CellPatch p, HttpContext http, CancellationToken ct) =>
        {
            if (!BulkEndpoints.HasRole(http, "wms.operator")) return Results.Json(new { error = "Yetkiniz yok" }, statusCode: 403);
            if (p.Field != "isActive" || p.Value is not ("true" or "false"))
                return Results.BadRequest(new { error = "Bu alan düzenlenemez veya değer geçersiz" });
            await using var cmd = ds.CreateCommand("UPDATE catalog_products SET is_active = @v, updated_at = now() WHERE id = @id");
            cmd.Parameters.AddWithValue("v", p.Value == "true");
            cmd.Parameters.AddWithValue("id", id);
            return await cmd.ExecuteNonQueryAsync(ct) == 1 ? Results.Ok() : Results.NotFound(new { error = "Kayıt bulunamadı" });
        });
    }
}
