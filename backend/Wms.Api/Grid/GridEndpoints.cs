using Npgsql;

namespace Wms.Api.Grid;

/// <summary>Shared read endpoints for any grid definition: query, count, and tab-counts.</summary>
public static class GridEndpoints
{
    public static void Map(RouteGroupBuilder g, GridDefinition def, NpgsqlDataSource ds)
    {
        var qb = new GridQueryBuilder(def);

        g.MapPost("/query", async (GridQuery q, CancellationToken ct) =>
        {
            try
            {
                GridQueryBuilder.ValidatePaging(q);
                var w = qb.BuildWhere(q);
                var cols = string.Join(", ", def.Columns.Select(c => $"{c.Sql} AS \"{c.Field}\""));
                var sql = $"SELECT {cols} FROM {def.Table} WHERE {w.Where} ORDER BY {qb.BuildOrderBy(q)} LIMIT {q.PageSize} OFFSET {(long)(q.Page - 1) * q.PageSize}";
                await using var cmd = ds.CreateCommand(sql);
                cmd.Parameters.AddRange(w.Params.ToArray());
                var rows = new List<Dictionary<string, object?>>(q.PageSize);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    var row = new Dictionary<string, object?>(r.FieldCount);
                    for (int i = 0; i < r.FieldCount; i++)
                        row[r.GetName(i)] = await r.IsDBNullAsync(i, ct) ? null : r.GetValue(i);
                    rows.Add(row);
                }
                return Results.Ok(new GridPage(rows, q.Page, q.PageSize));
            }
            catch (GridValidationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        });

        g.MapPost("/count", async (GridQuery q, CancellationToken ct) =>
        {
            try
            {
                var w = qb.BuildWhere(q);
                await using var cmd = ds.CreateCommand($"SELECT count(*) FROM {def.Table} WHERE {w.Where}");
                cmd.Parameters.AddRange(w.Params.ToArray());
                var total = (long)(await cmd.ExecuteScalarAsync(ct))!;
                return Results.Ok(new { total });
            }
            catch (GridValidationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        });

        // Tab counts apply search and column filters while excluding the active tab predicate
        g.MapPost("/tab-counts", async (GridQuery q, CancellationToken ct) =>
        {
            try
            {
                var w = qb.BuildWhere(q, includeTab: false);
                var agg = string.Join(", ", def.Tabs.Select((t, i) => $"count(*) FILTER (WHERE {t.Sql}) AS t{i}"));
                await using var cmd = ds.CreateCommand($"SELECT {agg} FROM {def.Table} WHERE {w.Where}");
                cmd.Parameters.AddRange(w.Params.ToArray());
                await using var r = await cmd.ExecuteReaderAsync(ct);
                var res = new Dictionary<string, long>();
                if (await r.ReadAsync(ct))
                    for (int i = 0; i < def.Tabs.Count; i++) res[def.Tabs[i].Key] = r.GetInt64(i);
                return Results.Ok(res);
            }
            catch (GridValidationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        });
    }
}
