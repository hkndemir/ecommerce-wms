using System.Globalization;
using System.Text;
using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace Wms.Api.Grid;

public sealed class ExportCol { public string Field { get; set; } = ""; public string Header { get; set; } = ""; }
public sealed class ExportRequest
{
    public string Scope { get; set; } = "filtered";        // "selected" | "filtered"
    public SelectionSpec? Selection { get; set; }
    public GridQuery Query { get; set; } = new();
    public List<ExportCol> Columns { get; set; } = [];
}

/// <summary>Per-user/per-screen layout persistence and streaming CSV export endpoints.</summary>
public static class LayoutAndExport
{
    static readonly TimeZoneInfo Istanbul = TimeZoneInfo.FindSystemTimeZoneById("Europe/Istanbul");
    static readonly CultureInfo Tr = CultureInfo.GetCultureInfo("tr-TR");

    public static void Map(RouteGroupBuilder g, GridDefinition def, NpgsqlDataSource ds)
    {
        g.MapGet("/layout", async (HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireUser(http, def.ReadRole, out var principal) is { } authErr) return authErr;
            await using var cmd = ds.CreateCommand("SELECT config FROM grid_user_configs WHERE user_id=@u AND screen_key=@s");
            cmd.Parameters.AddWithValue("u", principal!.UserId);
            cmd.Parameters.AddWithValue("s", def.Key);
            return await cmd.ExecuteScalarAsync(ct) is string json ? Results.Content(json, "application/json") : Results.NotFound();
        });

        g.MapPut("/layout", async (HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireUser(http, def.ReadRole, out var principal) is { } authErr) return authErr;
            using var doc = await JsonDocument.ParseAsync(http.Request.Body, cancellationToken: ct);
            var json = doc.RootElement.GetRawText();
            if (json.Length > 64_000) return Results.BadRequest(new { error = "Düzen çok büyük" });
            await using var cmd = ds.CreateCommand(
                "INSERT INTO grid_user_configs(user_id, screen_key, config, updated_at) VALUES (@u,@s,@c,now()) " +
                "ON CONFLICT (user_id, screen_key) DO UPDATE SET config = EXCLUDED.config, updated_at = now()");
            cmd.Parameters.AddWithValue("u", principal!.UserId);
            cmd.Parameters.AddWithValue("s", def.Key);
            cmd.Parameters.Add(new NpgsqlParameter("c", NpgsqlDbType.Jsonb) { Value = json });
            await cmd.ExecuteNonQueryAsync(ct);
            return Results.NoContent();
        });

        g.MapDelete("/layout", async (HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireUser(http, def.ReadRole, out var principal) is { } authErr) return authErr;
            await using var cmd = ds.CreateCommand("DELETE FROM grid_user_configs WHERE user_id=@u AND screen_key=@s");
            cmd.Parameters.AddWithValue("u", principal!.UserId);
            cmd.Parameters.AddWithValue("s", def.Key);
            await cmd.ExecuteNonQueryAsync(ct);
            return Results.NoContent();
        });

        var qb = new GridQueryBuilder(def);
        g.MapPost("/export", async (ExportRequest req, HttpContext http) =>
        {
            if (GridAuth.RequireRole(http, def.ExportRole) is { } authErr)
            {
                await authErr.ExecuteAsync(http);
                return;
            }
            var ct = http.RequestAborted;
            string where; List<NpgsqlParameter> prms;
            List<GridColumn> cols;
            try
            {
                cols = req.Columns.Select(c => def.Find(c.Field) is { Exportable: true } f ? f : throw new GridValidationException($"Dışa aktarılamayan kolon: {c.Field}")).ToList();
                if (cols.Count == 0) throw new GridValidationException("Kolon seçilmedi");
                if (req.Scope == "selected")
                    (where, prms) = BulkEndpoints.SelectionWhere(qb, def, req.Selection ?? throw new GridValidationException("Seçim gerekli"));
                else { var w = qb.BuildWhere(req.Query); where = w.Where; prms = w.Params; }
                var order = qb.BuildOrderBy(req.Query);

                var sql = $"SELECT {string.Join(", ", cols.Select(c => c.Sql))} FROM {def.Table} WHERE {where} ORDER BY {order}";
                await using var cmd = ds.CreateCommand(sql);
                cmd.Parameters.AddRange(prms.ToArray());
                await using var reader = await cmd.ExecuteReaderAsync(ct); // Stream rows forward-only without buffering in memory

                http.Response.ContentType = "text/csv; charset=utf-8";
                http.Response.Headers.ContentDisposition = $"attachment; filename=\"{def.Key}-{DateTime.Now:yyyyMMdd-HHmmss}.csv\"";
                await http.Response.Body.WriteAsync(new byte[] { 0xEF, 0xBB, 0xBF }, ct); // UTF-8 BOM for Excel Turkish character support
                await using var w2 = new StreamWriter(http.Response.Body, new UTF8Encoding(false), 64 * 1024, leaveOpen: true);
                await w2.WriteAsync(string.Join(';', req.Columns.Select(c => Cell(c.Header, ColType.Text))) + "\r\n");

                long n = 0;
                while (await reader.ReadAsync(ct))
                {
                    var sb = new StringBuilder();
                    for (int i = 0; i < cols.Count; i++)
                    {
                        if (i > 0) sb.Append(';');
                        sb.Append(await reader.IsDBNullAsync(i, ct) ? "" : Cell(reader.GetValue(i), cols[i].Type));
                    }
                    sb.Append("\r\n");
                    await w2.WriteAsync(sb.ToString());
                    if (++n % 2000 == 0) { await w2.FlushAsync(ct); await http.Response.Body.FlushAsync(ct); }
                }
                await w2.FlushAsync(ct);
            }
            catch (GridValidationException ex)
            {
                if (!http.Response.HasStarted) { http.Response.StatusCode = 400; await http.Response.WriteAsJsonAsync(new { error = ex.Message }, ct); }
            }
            catch (OperationCanceledException) { /* Client canceled the export */ }
        });
    }

    /// <summary>Formats a CSV cell with ';' delimiter, RFC quoting, and formula-injection neutralization for text starting with =, +, -, @.</summary>
    public static string Cell(object value, ColType type)
    {
        string s = value switch
        {
            DateTimeOffset d => TimeZoneInfo.ConvertTime(d, Istanbul).ToString("dd.MM.yyyy HH:mm", Tr),
            DateTime d => ToIstanbul(d).ToString("dd.MM.yyyy HH:mm", Tr),
            DateOnly d => d.ToString("dd.MM.yyyy", Tr),
            bool b => b ? "Evet" : "Hayır",
            decimal m => m.ToString(Tr),
            IFormattable f => f.ToString(null, Tr),
            _ => value.ToString() ?? ""
        };
        if (value is string && s.Length > 0 && "=+-@\t\r".Contains(s[0])) s = "'" + s;
        if (s.IndexOfAny([';', '"', '\r', '\n']) >= 0) s = "\"" + s.Replace("\"", "\"\"") + "\"";
        return s;
    }

    static DateTime ToIstanbul(DateTime d) => d.Kind switch
    {
        DateTimeKind.Utc => TimeZoneInfo.ConvertTimeFromUtc(d, Istanbul),
        DateTimeKind.Local => TimeZoneInfo.ConvertTime(d, Istanbul),
        _ => d,
    };
}
