using System.Globalization;
using Npgsql;

namespace Wms.Api.Grid;

/// <summary>Generates parameterized SQL from a GridDefinition. Client column names and operators are never interpolated directly.</summary>
public sealed class GridQueryBuilder(GridDefinition def)
{
    public static readonly int[] AllowedPageSizes = [10, 25, 50, 100];
    const string Tz = "Europe/Istanbul";

    public sealed class Built
    {
        public string Where = "TRUE";
        public List<NpgsqlParameter> Params = [];
    }

    public Built BuildWhere(GridQuery q, bool includeTab = true)
    {
        var b = new Built();
        var parts = new List<string>();
        int n = 0;
        string P(object v)
        {
            var name = "p" + n++;
            b.Params.Add(new NpgsqlParameter(name, v));
            return "@" + name;
        }

        // Global search across configured searchable columns with Turkish case folding
        if (!string.IsNullOrWhiteSpace(q.Search))
        {
            var cols = def.Columns.Where(c => c.Searchable).ToList();
            if (cols.Count > 0)
            {
                var pat = P("%" + EscapeLike(q.Search.Trim()) + "%");
                parts.Add("(" + string.Join(" OR ", cols.Select(c => $"tr_lower({c.Sql}) LIKE tr_lower({pat})")) + ")");
            }
        }

        if (includeTab && !string.IsNullOrEmpty(q.Tab) && q.Tab != "all")
        {
            var tab = def.Tabs.FirstOrDefault(t => t.Key == q.Tab)
                      ?? throw new GridValidationException($"Bilinmeyen sekme: {q.Tab}");
            parts.Add($"({tab.Sql})");
        }

        foreach (var f in q.Filters)
        {
            var col = def.Find(f.Field);
            if (col is null || !col.Filterable) throw new GridValidationException($"Geçersiz filtre kolonu: {f.Field}");
            parts.Add(BuildFilter(col, f, P));
        }

        if (parts.Count > 0) b.Where = string.Join(" AND ", parts);
        return b;
    }

    static string BuildFilter(GridColumn c, FilterSpec f, Func<object, string> P) => c.Type switch
    {
        ColType.Text => TextFilter(c, f, P),
        ColType.Number => NumberFilter(c, f, P),
        ColType.Date => DateFilter(c, f, P),
        ColType.List => ListFilter(c, f, P),
        ColType.Lookup => LookupFilter(c, f, P),
        ColType.Bool => BoolFilter(c, f),
        _ => throw new GridValidationException("Desteklenmeyen kolon tipi")
    };

    static string TextFilter(GridColumn c, FilterSpec f, Func<object, string> P)
    {
        var col = c.Sql;
        switch (f.Op)
        {
            case "empty": return $"({col} IS NULL OR {col} = '')";
            case "notEmpty": return $"({col} IS NOT NULL AND {col} <> '')";
        }
        var v = f.Value ?? throw new GridValidationException("Değer gerekli");
        var esc = EscapeLike(v);
        return f.Op switch
        {
            "contains" => $"tr_lower({col}) LIKE tr_lower({P("%" + esc + "%")})",
            "notContains" => $"({col} IS NULL OR tr_lower({col}) NOT LIKE tr_lower({P("%" + esc + "%")}))",
            "equals" => $"tr_lower({col}) = tr_lower({P(v)})",
            "startsWith" => $"tr_lower({col}) LIKE tr_lower({P(esc + "%")})",
            "endsWith" => $"tr_lower({col}) LIKE tr_lower({P("%" + esc)})",
            _ => throw new GridValidationException($"Geçersiz metin koşulu: {f.Op}")
        };
    }

    static string NumberFilter(GridColumn c, FilterSpec f, Func<object, string> P)
    {
        var col = c.Sql;
        switch (f.Op)
        {
            case "empty": return $"{col} IS NULL";
            case "notEmpty": return $"{col} IS NOT NULL";
        }
        decimal Num(string? s) => decimal.TryParse(s, NumberStyles.Number, CultureInfo.InvariantCulture, out var d)
            ? d : throw new GridValidationException("Geçersiz sayı");
        if (f.Op == "between") return $"{col} BETWEEN {P(Num(f.Value))} AND {P(Num(f.Value2))}";
        var op = f.Op switch
        {
            "eq" => "=", "ne" => "<>", "gt" => ">", "gte" => ">=", "lt" => "<", "lte" => "<=",
            _ => throw new GridValidationException($"Geçersiz sayı koşulu: {f.Op}")
        };
        return $"{col} {op} {P(Num(f.Value))}";
    }

    static string DateFilter(GridColumn c, FilterSpec f, Func<object, string> P)
    {
        var col = c.Sql;
        // Day boundary anchored to Europe/Istanbul; keeps the column sargable for B-tree indexes
        var today = $"(date_trunc('day', now() AT TIME ZONE '{Tz}') AT TIME ZONE '{Tz}')";
        DateTimeOffset Dt(string? s) => DateTimeOffset.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var d)
            ? d : throw new GridValidationException("Geçersiz tarih");
        return f.Op switch
        {
            "empty" => $"{col} IS NULL",
            "notEmpty" => $"{col} IS NOT NULL",
            "today" => $"({col} >= {today} AND {col} < {today} + interval '1 day')",
            "yesterday" => $"({col} >= {today} - interval '1 day' AND {col} < {today})",
            "last7" => $"{col} >= {today} - interval '6 days'",
            "last30" => $"{col} >= {today} - interval '29 days'",
            "thisMonth" => $"({col} >= (date_trunc('month', now() AT TIME ZONE '{Tz}') AT TIME ZONE '{Tz}') " +
                           $"AND {col} < (date_trunc('month', now() AT TIME ZONE '{Tz}') + interval '1 month') AT TIME ZONE '{Tz}')",
            "before" => $"{col} < {P(Dt(f.Value))}",
            "after" => $"{col} >= {P(Dt(f.Value))}",
            "between" => $"({col} >= {P(Dt(f.Value))} AND {col} < {P(Dt(f.Value2))})",
            _ => throw new GridValidationException($"Geçersiz tarih koşulu: {f.Op}")
        };
    }

    static string ListFilter(GridColumn c, FilterSpec f, Func<object, string> P)
    {
        var vals = f.Values ?? throw new GridValidationException("Değer listesi gerekli");
        if (vals.Length == 0) return "TRUE";
        return f.Op switch
        {
            "in" => $"{c.Sql} = ANY({P(vals)})",
            "notIn" => $"({c.Sql} IS NULL OR {c.Sql} <> ALL({P(vals)}))",
            _ => throw new GridValidationException($"Geçersiz liste koşulu: {f.Op}")
        };
    }

    static string LookupFilter(GridColumn c, FilterSpec f, Func<object, string> P)
    {
        var vals = (f.Values ?? []).Select(v => int.TryParse(v, out var i) ? i : throw new GridValidationException("Geçersiz id")).ToArray();
        if (vals.Length == 0) return "TRUE";
        return f.Op switch
        {
            "in" => $"{c.Sql} = ANY({P(vals)})",
            "notIn" => $"{c.Sql} <> ALL({P(vals)})",
            _ => throw new GridValidationException($"Geçersiz lookup koşulu: {f.Op}")
        };
    }

    static string BoolFilter(GridColumn c, FilterSpec f) => f.Op switch
    {
        "all" => "TRUE",
        "yes" => $"{c.Sql} = TRUE",
        "no" => $"{c.Sql} = FALSE",
        _ => throw new GridValidationException($"Geçersiz evet/hayır koşulu: {f.Op}")
    };

    /// <summary>Builds ORDER BY using allowlisted columns, Turkish ICU collation, and a deterministic unique ID tie-breaker.</summary>
    public string BuildOrderBy(GridQuery q)
    {
        var items = new List<string>();
        foreach (var s in q.Sort)
        {
            var col = def.Find(s.Field);
            if (col is null || !col.Sortable) throw new GridValidationException($"Geçersiz sıralama kolonu: {s.Field}");
            var dir = s.Dir switch { "asc" => "ASC", "desc" => "DESC", _ => throw new GridValidationException("Geçersiz yön") };
            var expr = col.Type == ColType.Text ? $"{col.Sql} COLLATE tr_icu" : col.Sql;
            items.Add($"{expr} {dir} NULLS LAST");
        }
        items.Add($"{def.IdColumn} DESC"); // Deterministic tie-breaker to prevent duplicate or skipped rows across pages
        return string.Join(", ", items);
    }

    public static void ValidatePaging(GridQuery q)
    {
        if (q.PageSize > 100) throw new GridValidationException("Sayfa boyutu en fazla 100 olabilir");
        if (!AllowedPageSizes.Contains(q.PageSize)) throw new GridValidationException("Sayfa boyutu 10, 25, 50 veya 100 olmalı");
        if (q.Page < 1) throw new GridValidationException("Sayfa >= 1 olmalı");
    }

    static string EscapeLike(string s) => s.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_");
}
