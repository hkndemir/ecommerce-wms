using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace Wms.Api.Grid;

public sealed class SelectionSpec
{
    public string Mode { get; set; } = "ids";           // "ids" | "allMatching"
    public long[]? Ids { get; set; }
    public GridQuery? Query { get; set; }
    public long[]? ExcludedIds { get; set; }
    public long? ExpectedCount { get; set; }
}

public sealed class BulkRequest
{
    public SelectionSpec Selection { get; set; } = new();
    public string IdempotencyKey { get; set; } = "";
    public bool ConfirmCountChange { get; set; }
}

/// <summary>Bulk action descriptor: eligible rows are updated via SetSql; remaining selected rows are reported as failed.</summary>
public sealed record BulkAction(string Key, string Role, string EligibleSql, string SetSql);

public static class BulkEndpoints
{
    public static void Map(RouteGroupBuilder g, GridDefinition def, NpgsqlDataSource ds, IEnumerable<BulkAction> actions)
    {
        var qb = new GridQueryBuilder(def);
        var map = actions.ToDictionary(a => a.Key);

        g.MapPost("/bulk/{action}", async (string action, BulkRequest req, HttpContext http, CancellationToken ct) =>
        {
            if (!map.TryGetValue(action, out var act)) return Results.NotFound(new { error = "Bilinmeyen işlem" });
            if (!HasRole(http, act.Role)) return Results.Json(new { error = "Bu işlem için yetkiniz yok" }, statusCode: 403);
            if (string.IsNullOrWhiteSpace(req.IdempotencyKey) || req.IdempotencyKey.Length > 100)
                return Results.BadRequest(new { error = "idempotencyKey gerekli" });

            try
            {
                await using var conn = await ds.OpenConnectionAsync(ct);
                await using var tx = await conn.BeginTransactionAsync(ct);

                // Serialize concurrent retries with the same key; subsequent calls return the stored response
                await using (var lk = new NpgsqlCommand("SELECT pg_advisory_xact_lock(hashtext(@k))", conn, tx))
                {
                    lk.Parameters.AddWithValue("k", $"{def.Key}:{act.Key}:{req.IdempotencyKey}");
                    await lk.ExecuteNonQueryAsync(ct);
                }
                await using (var chk = new NpgsqlCommand("SELECT response FROM grid_idempotency WHERE key = @k", conn, tx))
                {
                    chk.Parameters.AddWithValue("k", $"{def.Key}:{act.Key}:{req.IdempotencyKey}");
                    if (await chk.ExecuteScalarAsync(ct) is string saved)
                        return Results.Content(saved, "application/json");
                }

                var (selWhere, prms) = SelectionWhere(qb, def, req.Selection);

                long selected;
                await using (var c = new NpgsqlCommand($"SELECT count(*) FROM {def.Table} WHERE {selWhere}", conn, tx))
                {
                    c.Parameters.AddRange(Clone(prms));
                    selected = (long)(await c.ExecuteScalarAsync(ct))!;
                }

                if (req.Selection.Mode == "allMatching" && req.Selection.ExpectedCount != selected && !req.ConfirmCountChange)
                    return Results.Json(new { error = "count-mismatch", expected = req.Selection.ExpectedCount, actual = selected }, statusCode: 409);

                long updated;
                await using (var u = new NpgsqlCommand($"UPDATE {def.Table} SET {act.SetSql} WHERE ({selWhere}) AND ({act.EligibleSql})", conn, tx))
                {
                    u.Parameters.AddRange(Clone(prms));
                    updated = await u.ExecuteNonQueryAsync(ct);
                }

                var result = new { selected, updated, failed = selected - updated };
                var json = JsonSerializer.Serialize(result, new JsonSerializerOptions(JsonSerializerDefaults.Web));
                await using (var ins = new NpgsqlCommand("INSERT INTO grid_idempotency(key, response) VALUES (@k, @r) ON CONFLICT DO NOTHING", conn, tx))
                {
                    ins.Parameters.AddWithValue("k", $"{def.Key}:{act.Key}:{req.IdempotencyKey}");
                    ins.Parameters.Add(new NpgsqlParameter("r", NpgsqlDbType.Jsonb) { Value = json });
                    await ins.ExecuteNonQueryAsync(ct);
                }
                await tx.CommitAsync(ct);
                return Results.Content(json, "application/json");
            }
            catch (GridValidationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        });
    }

    public static bool HasRole(HttpContext http, string role) =>
        http.Request.Headers["X-Roles"].ToString().Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).Contains(role);

    /// <summary>Builds the selection predicate without transferring all IDs: supports filter + excludedIds or bounded explicit ID arrays.</summary>
    public static (string where, List<NpgsqlParameter> prms) SelectionWhere(GridQueryBuilder qb, GridDefinition def, SelectionSpec s)
    {
        if (s.Mode == "ids")
        {
            if (s.Ids is null || s.Ids.Length == 0) throw new GridValidationException("Seçim boş");
            if (s.Ids.Length > 10_000) throw new GridValidationException("Çok fazla ID; 'tümünü seç' kullanın");
            return ($"{def.IdColumn} = ANY(@sid)", [new NpgsqlParameter("sid", s.Ids)]);
        }
        if (s.Mode != "allMatching") throw new GridValidationException("Geçersiz seçim modu");
        var w = qb.BuildWhere(s.Query ?? new GridQuery());
        var where = w.Where;
        if (s.ExcludedIds is { Length: > 0 })
        {
            where = $"({where}) AND {def.IdColumn} <> ALL(@sex)";
            w.Params.Add(new NpgsqlParameter("sex", s.ExcludedIds));
        }
        return (where, w.Params);
    }

    // Clone parameter instances so they can be reused across separate NpgsqlCommand executions
    static NpgsqlParameter[] Clone(List<NpgsqlParameter> p) => p.Select(x => (NpgsqlParameter)x.Clone()).ToArray();
}
