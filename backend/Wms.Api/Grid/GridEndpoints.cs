using System.Data;
using Npgsql;

namespace Wms.Api.Grid;

/// <summary>Shared read endpoints for any grid definition: query, count, and tab-counts.</summary>
public static class GridEndpoints
{
    private const long DeepOffsetThreshold = 5_000;

    public static void Map(RouteGroupBuilder g, GridDefinition def, NpgsqlDataSource ds)
    {
        var qb = new GridQueryBuilder(def);

        g.MapPost("/query", async (GridQuery q, HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireRole(http, def.ReadRole) is { } authErr) return authErr;
            try
            {
                GridQueryBuilder.ValidatePaging(q);
                var w = qb.BuildWhere(q);
                var offset = (long)(q.Page - 1) * q.PageSize;

                if (offset < DeepOffsetThreshold)
                {
                    var cols = string.Join(", ", def.Columns.Select(c => $"{c.Sql} AS \"{c.Field}\""));
                    var sql = $"SELECT {cols} FROM {def.Table} WHERE {w.Where} ORDER BY {qb.BuildOrderBy(q)} LIMIT {q.PageSize} OFFSET {offset}";
                    await using var cmd = ds.CreateCommand(sql);
                    cmd.Parameters.AddRange(w.Params.ToArray());
                    return Results.Ok(new GridPage(await ReadRowsAsync(cmd, q.PageSize, ct), q.Page, q.PageSize));
                }

                // Deep pagination: use a single REPEATABLE READ snapshot so total count and flipped/deferred-join
                // slice come from the exact same MVCC view, turning deep last-page jumps into OFFSET 0 Top-N scans.
                await using var conn = await ds.OpenConnectionAsync(ct);
                await using var tx = await conn.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);

                long total;
                await using (var countCmd = new NpgsqlCommand($"SELECT count(*) FROM {def.Table} WHERE {w.Where}", conn, tx))
                {
                    countCmd.Parameters.AddRange(w.Params.Select(p => (NpgsqlParameter)p.Clone()).ToArray());
                    total = (long)(await countCmd.ExecuteScalarAsync(ct))!;
                }

                var plan = GridQueryBuilder.ComputeDeepPagePlan(offset, q.PageSize, total);
                if (plan.Take == 0)
                    return Results.Ok(new GridPage([], q.Page, q.PageSize));

                var orderSql = qb.BuildOrderBy(q, reverse: plan.Reverse);
                var pageSql = qb.BuildDeferredPageSql(w.Where, orderSql, plan.Take, plan.EffectiveOffset, plan.Reverse);
                await using var pageCmd = new NpgsqlCommand(pageSql, conn, tx);
                pageCmd.Parameters.AddRange(w.Params.Select(p => (NpgsqlParameter)p.Clone()).ToArray());
                var rows = await ReadRowsAsync(pageCmd, plan.Take, ct);
                return Results.Ok(new GridPage(rows, q.Page, q.PageSize));
            }
            catch (GridValidationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        });

        g.MapPost("/count", async (GridQuery q, HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireRole(http, def.ReadRole) is { } authErr) return authErr;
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
        g.MapPost("/tab-counts", async (GridQuery q, HttpContext http, CancellationToken ct) =>
        {
            if (GridAuth.RequireRole(http, def.ReadRole) is { } authErr) return authErr;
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

    private static async Task<List<Dictionary<string, object?>>> ReadRowsAsync(NpgsqlCommand cmd, int capacity, CancellationToken ct)
    {
        var rows = new List<Dictionary<string, object?>>(capacity);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct))
        {
            var row = new Dictionary<string, object?>(r.FieldCount);
            for (int i = 0; i < r.FieldCount; i++)
                row[r.GetName(i)] = await r.IsDBNullAsync(i, ct) ? null : r.GetValue(i);
            rows.Add(row);
        }
        return rows;
    }
}
