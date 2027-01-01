using System.Globalization;
using System.Text.RegularExpressions;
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

    static readonly Regex DotThousandsRegex = new(@"^\d{1,3}(\.\d{3})+$", RegexOptions.Compiled);
    static readonly Regex SingleDotThousandsRegex = new(@"^[1-9]\d{0,2}\.\d{3}$", RegexOptions.Compiled);
    static readonly Regex CommaThousandsRegex = new(@"^\d{1,3}(,\d{3})+$", RegexOptions.Compiled);
    static readonly Regex DigitsRegex = new(@"^\d+$", RegexOptions.Compiled);

    /// <summary>
    /// Parses numeric filter inputs supporting both Turkish (100,50 / 1.250,50) and dot-decimal (100.50 / 1,250.50) formats
    /// without silently stripping decimal commas as InvariantCulture thousands separators.
    /// </summary>
    public static decimal ParseNumber(string? raw)
    {
        var s = raw?.Trim();
        if (string.IsNullOrEmpty(s)) throw new GridValidationException("Geçersiz sayı");

        string sign = "";
        if (s[0] is '+' or '-')
        {
            sign = s[0] == '-' ? "-" : "";
            s = s[1..];
        }
        if (s.Length == 0) throw new GridValidationException("Geçersiz sayı");

        int dotCount = 0, commaCount = 0;
        for (int i = 0; i < s.Length; i++)
        {
            char ch = s[i];
            if (ch == '.') dotCount++;
            else if (ch == ',') commaCount++;
            else if (ch is < '0' or > '9') throw new GridValidationException("Geçersiz sayı");
        }

        string normalized;
        if (dotCount > 0 && commaCount > 0)
        {
            int lastDot = s.LastIndexOf('.');
            int lastComma = s.LastIndexOf(',');
            if (lastComma > lastDot)
            {
                // Turkish format: 1.250,50
                if (commaCount != 1) throw new GridValidationException("Geçersiz sayı");
                var intPart = s[..lastComma];
                var fracPart = s[(lastComma + 1)..];
                if (!DotThousandsRegex.IsMatch(intPart) || !DigitsRegex.IsMatch(fracPart))
                    throw new GridValidationException("Geçersiz sayı");
                normalized = intPart.Replace(".", "") + "." + fracPart;
            }
            else
            {
                // English format: 1,250.50
                if (dotCount != 1) throw new GridValidationException("Geçersiz sayı");
                var intPart = s[..lastDot];
                var fracPart = s[(lastDot + 1)..];
                if (!CommaThousandsRegex.IsMatch(intPart) || !DigitsRegex.IsMatch(fracPart))
                    throw new GridValidationException("Geçersiz sayı");
                normalized = intPart.Replace(",", "") + "." + fracPart;
            }
        }
        else if (commaCount == 1)
        {
            int idx = s.IndexOf(',');
            var intPart = s[..idx];
            var fracPart = s[(idx + 1)..];
            if (intPart.Length == 0 || fracPart.Length == 0)
                throw new GridValidationException("Geçersiz sayı");
            normalized = intPart + "." + fracPart;
        }
        else if (commaCount > 1)
        {
            if (!CommaThousandsRegex.IsMatch(s)) throw new GridValidationException("Geçersiz sayı");
            normalized = s.Replace(",", "");
        }
        else if (dotCount == 1)
        {
            int idx = s.IndexOf('.');
            var intPart = s[..idx];
            var fracPart = s[(idx + 1)..];
            if (intPart.Length == 0 || fracPart.Length == 0)
                throw new GridValidationException("Geçersiz sayı");
            // Turkish grid displays thousands with '.' (e.g. "1.250", "12.500"): treat [1-9]d{0,2}.ddd as thousands,
            // while keeping "0.125", "100.50", and "100.5" as dot-decimals.
            normalized = SingleDotThousandsRegex.IsMatch(s) ? intPart + fracPart : s;
        }
        else if (dotCount > 1)
        {
            if (!DotThousandsRegex.IsMatch(s)) throw new GridValidationException("Geçersiz sayı");
            normalized = s.Replace(".", "");
        }
        else
        {
            normalized = s;
        }

        return decimal.TryParse(sign + normalized, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var d)
            ? d : throw new GridValidationException("Geçersiz sayı");
    }

    static string NumberFilter(GridColumn c, FilterSpec f, Func<object, string> P)
    {
        var col = c.Sql;
        switch (f.Op)
        {
            case "empty": return $"{col} IS NULL";
            case "notEmpty": return $"{col} IS NOT NULL";
        }
        if (c.IsInteger) return IntegerFilter(col, f, P);

        if (f.Op == "between") return $"{col} BETWEEN {P(ParseNumber(f.Value))} AND {P(ParseNumber(f.Value2))}";
        var op = f.Op switch
        {
            "eq" => "=", "ne" => "<>", "gt" => ">", "gte" => ">=", "lt" => "<", "lte" => "<=",
            _ => throw new GridValidationException($"Geçersiz sayı koşulu: {f.Op}")
        };
        return $"{col} {op} {P(ParseNumber(f.Value))}";
    }

    /// <summary>
    /// Emits native int4 parameters for integer columns so PostgreSQL uses column histograms
    /// instead of casting integer -> numeric and falling back to an expensive index scan.
    /// </summary>
    static string IntegerFilter(string col, FilterSpec f, Func<object, string> P)
    {
        if (f.Op == "between")
        {
            var loDec = Math.Ceiling(ParseNumber(f.Value));
            var hiDec = Math.Floor(ParseNumber(f.Value2));
            if (loDec > hiDec || loDec > int.MaxValue || hiDec < int.MinValue) return "FALSE";
            int lo = loDec < int.MinValue ? int.MinValue : (int)loDec;
            int hi = hiDec > int.MaxValue ? int.MaxValue : (int)hiDec;
            return $"{col} BETWEEN {P(lo)} AND {P(hi)}";
        }

        var d = ParseNumber(f.Value);
        bool isExactInt = decimal.Truncate(d) == d && d >= int.MinValue && d <= int.MaxValue;

        switch (f.Op)
        {
            case "eq":
                return isExactInt ? $"{col} = {P((int)d)}" : "FALSE";
            case "ne":
                return isExactInt ? $"{col} <> {P((int)d)}" : $"{col} IS NOT NULL";
            case "gt":
            {
                var floor = Math.Floor(d);
                if (floor >= int.MaxValue) return "FALSE";
                if (floor < int.MinValue) return $"{col} IS NOT NULL";
                return $"{col} > {P((int)floor)}";
            }
            case "gte":
            {
                var ceil = Math.Ceiling(d);
                if (ceil > int.MaxValue) return "FALSE";
                if (ceil <= int.MinValue) return $"{col} IS NOT NULL";
                return $"{col} >= {P((int)ceil)}";
            }
            case "lt":
            {
                var ceil = Math.Ceiling(d);
                if (ceil <= int.MinValue) return "FALSE";
                if (ceil > int.MaxValue) return $"{col} IS NOT NULL";
                return $"{col} < {P((int)ceil)}";
            }
            case "lte":
            {
                var floor = Math.Floor(d);
                if (floor < int.MinValue) return "FALSE";
                if (floor >= int.MaxValue) return $"{col} IS NOT NULL";
                return $"{col} <= {P((int)floor)}";
            }
            default:
                throw new GridValidationException($"Geçersiz sayı koşulu: {f.Op}");
        }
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

    /// <summary>
    /// Builds ORDER BY using allowlisted columns, Turkish ICU collation, and a deterministic unique ID tie-breaker.
    /// When reverse=true, produces the exact mathematical inverse total order (flipping ASC/DESC and NULLS LAST/FIRST).
    /// </summary>
    public string BuildOrderBy(GridQuery q, bool reverse = false)
    {
        var items = new List<string>();
        foreach (var s in q.Sort)
        {
            var col = def.Find(s.Field);
            if (col is null || !col.Sortable) throw new GridValidationException($"Geçersiz sıralama kolonu: {s.Field}");
            var dir = s.Dir switch
            {
                "asc" => reverse ? "DESC" : "ASC",
                "desc" => reverse ? "ASC" : "DESC",
                _ => throw new GridValidationException("Geçersiz yön")
            };
            var nulls = reverse ? "NULLS FIRST" : "NULLS LAST";
            var expr = col.Type is ColType.Text or ColType.List ? $"{col.Sql} COLLATE tr_icu" : col.Sql;
            items.Add($"{expr} {dir} {nulls}");
        }
        // Deterministic tie-breaker to prevent duplicate or skipped rows across pages
        items.Add($"{def.IdColumn} {(reverse ? "ASC" : "DESC")}");
        return string.Join(", ", items);
    }

    public readonly record struct DeepPagePlan(int Take, long EffectiveOffset, bool Reverse);

    /// <summary>
    /// Computes an exact deep-pagination plan. When offset lies in the second half of the result set,
    /// flips the sort order so jumping to the last page becomes OFFSET 0 LIMIT pageSize (Top-N heapsort or backward index scan).
    /// </summary>
    public static DeepPagePlan ComputeDeepPagePlan(long offset, int pageSize, long total)
    {
        if (offset >= total || total <= 0) return new DeepPagePlan(0, 0, false);
        var take = (int)Math.Min(pageSize, total - offset);
        if (offset > total / 2)
        {
            var revOffset = total - offset - take;
            return new DeepPagePlan(take, revOffset, true);
        }
        return new DeepPagePlan(take, offset, false);
    }

    /// <summary>Builds a late-row-lookup (deferred join) query that sorts only IDs before fetching wide columns.</summary>
    public string BuildDeferredPageSql(string where, string orderBy, int take, long offset, bool reverse)
    {
        var cols = string.Join(", ", def.Columns.Select(c => $"_t.{c.Sql} AS \"{c.Field}\""));
        var finalDir = reverse ? "DESC" : "ASC";
        return $"WITH _ids AS (" +
               $"SELECT {def.IdColumn}, row_number() OVER () AS _rn FROM (" +
               $"SELECT {def.IdColumn} FROM {def.Table} WHERE {where} ORDER BY {orderBy} LIMIT {take} OFFSET {offset}" +
               $") _sub) " +
               $"SELECT {cols} FROM _ids _p JOIN {def.Table} _t ON _t.{def.IdColumn} = _p.{def.IdColumn} ORDER BY _p._rn {finalDir}";
    }

    public static void ValidatePaging(GridQuery q)
    {
        if (q.PageSize > 100) throw new GridValidationException("Sayfa boyutu en fazla 100 olabilir");
        if (!AllowedPageSizes.Contains(q.PageSize)) throw new GridValidationException("Sayfa boyutu 10, 25, 50 veya 100 olmalı");
        if (q.Page < 1) throw new GridValidationException("Sayfa >= 1 olmalı");
    }

    static string EscapeLike(string s) => s.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_");
}
