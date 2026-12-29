using Wms.Api.Grid;
using Xunit;

namespace Wms.Api.Tests;

public class GridQueryBuilderTests
{
    private readonly GridQueryBuilder _qb = new(OrderGrid.Definition);

    [Fact]
    public void ValidatePaging_RejectsAbove100AndInvalidSizes()
    {
        Assert.Throws<GridValidationException>(() => GridQueryBuilder.ValidatePaging(new GridQuery { PageSize = 101 }));
        Assert.Throws<GridValidationException>(() => GridQueryBuilder.ValidatePaging(new GridQuery { PageSize = 15 }));
        Assert.Throws<GridValidationException>(() => GridQueryBuilder.ValidatePaging(new GridQuery { Page = 0, PageSize = 50 }));
        GridQueryBuilder.ValidatePaging(new GridQuery { Page = 1, PageSize = 50 });
        GridQueryBuilder.ValidatePaging(new GridQuery { Page = 20000, PageSize = 100 });
    }

    [Fact]
    public void BuildOrderBy_AlwaysAppendsUniqueIdTieBreakerAndTurkishCollation()
    {
        var q = new GridQuery
        {
            Sort = [new SortSpec("customerName", "asc"), new SortSpec("orderDate", "desc")]
        };
        var sql = _qb.BuildOrderBy(q);
        Assert.Equal("customer_name COLLATE tr_icu ASC NULLS LAST, order_date DESC NULLS LAST, id DESC", sql);
    }

    [Fact]
    public void BuildOrderBy_RejectsUnknownColumnOrDirection()
    {
        Assert.Throws<GridValidationException>(() =>
            _qb.BuildOrderBy(new GridQuery { Sort = [new SortSpec("id; DROP TABLE orders", "asc")] }));
        Assert.Throws<GridValidationException>(() =>
            _qb.BuildOrderBy(new GridQuery { Sort = [new SortSpec("orderNo", "sideways")] }));
    }

    [Fact]
    public void BuildWhere_UsesParameterizedQueriesAndTurkishLower()
    {
        var q = new GridQuery
        {
            Search = "İSTANBUL",
            Tab = "pending",
            Filters =
            [
                new FilterSpec { Field = "quantity", Op = "between", Value = "2", Value2 = "10" },
                new FilterSpec { Field = "channel", Op = "notIn", Values = ["Amazon"] },
                new FilterSpec { Field = "isGift", Op = "yes" },
            ]
        };
        var built = _qb.BuildWhere(q);
        Assert.Contains("tr_lower(customer_name) LIKE tr_lower(@p0)", built.Where);
        Assert.Contains("quantity BETWEEN @p1 AND @p2", built.Where);
        Assert.Contains("channel <> ALL(@p3)", built.Where);
        Assert.Contains("is_gift = TRUE", built.Where);
        Assert.Equal(4, built.Params.Count);
    }

    [Fact]
    public void BuildWhere_RejectsDisallowedFilterColumnAndOperator()
    {
        Assert.Throws<GridValidationException>(() =>
            _qb.BuildWhere(new GridQuery { Filters = [new FilterSpec { Field = "id", Op = "eq", Value = "1" }] }));
        Assert.Throws<GridValidationException>(() =>
            _qb.BuildWhere(new GridQuery { Filters = [new FilterSpec { Field = "orderNo", Op = "regex", Value = ".*" }] }));
    }

    [Theory]
    [InlineData("=SUM(A1:A2)", "'=SUM(A1:A2)")]
    [InlineData("+1+1", "'+1+1")]
    [InlineData("-cmd", "'-cmd")]
    [InlineData("@mention", "'@mention")]
    [InlineData("a;b", "\"a;b\"")]
    [InlineData("normal", "normal")]
    public void CsvCell_NeutralizesFormulaInjectionAndEscapesSemicolon(string input, string expected)
    {
        Assert.Equal(expected, LayoutAndExport.Cell(input, ColType.Text));
    }

    [Fact]
    public void SelectionWhere_SupportsAllMatchingWithExcludedIds()
    {
        var spec = new SelectionSpec
        {
            Mode = "allMatching",
            Query = new GridQuery { Search = "ısparta" },
            ExcludedIds = [101, 205],
            ExpectedCount = 1246,
        };
        var (where, prms) = BulkEndpoints.SelectionWhere(_qb, OrderGrid.Definition, spec);
        Assert.Contains("id <> ALL(@sex)", where);
        Assert.Contains(prms, p => p.ParameterName == "sex");
    }
}
