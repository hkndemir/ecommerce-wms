namespace Wms.Api.Grid;

public enum ColType { Text, Number, Date, List, Bool, Lookup }

/// <summary>Server-side allowlisted column definition. Client field names are resolved exclusively from this list.</summary>
public sealed record GridColumn(
    string Field,          // API field name (camelCase)
    string Sql,            // Static SQL column identifier (never user input)
    ColType Type,
    bool Sortable = true,
    bool Filterable = true,
    bool Searchable = false,
    bool Exportable = true,
    bool IsInteger = false);

public sealed record GridTab(string Key, string Sql);

/// <summary>Server-side definition for a list screen. Adding a new screen requires only a new definition.</summary>
public sealed record GridDefinition(
    string Key,
    string Table,
    string IdColumn,
    IReadOnlyList<GridColumn> Columns,
    IReadOnlyList<GridTab> Tabs,
    string? TabColumn = null,
    string ReadRole = "wms.viewer",
    string ExportRole = "wms.viewer")
{
    public GridColumn? Find(string field) => Columns.FirstOrDefault(c => c.Field == field);
}

// ---- Request models ----
public sealed record SortSpec(string Field, string Dir);

public sealed class FilterSpec
{
    public string Field { get; set; } = "";
    public string Op { get; set; } = "";
    public string? Value { get; set; }
    public string? Value2 { get; set; }
    public string[]? Values { get; set; }
}

public sealed class GridQuery
{
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
    public List<SortSpec> Sort { get; set; } = [];
    public string? Search { get; set; }
    public string? Tab { get; set; }
    public List<FilterSpec> Filters { get; set; } = [];
}

public sealed record GridPage(IReadOnlyList<Dictionary<string, object?>> Rows, int Page, int PageSize);
public sealed class GridValidationException(string message) : Exception(message);
