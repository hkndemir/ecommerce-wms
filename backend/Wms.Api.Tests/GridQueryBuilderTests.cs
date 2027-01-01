using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Npgsql;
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

        // List-type columns (e.g. status, channel, carrier) must also use Turkish ICU collation
        var listSql = _qb.BuildOrderBy(new GridQuery { Sort = [new SortSpec("status", "asc")] });
        Assert.Equal("status COLLATE tr_icu ASC NULLS LAST, id DESC", listSql);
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
    public void CsvCell_ConvertsUtcDateTimeToIstanbulTimeIncludingDayRollover()
    {
        var sameDayUtc = new DateTime(2026, 12, 29, 18, 22, 0, DateTimeKind.Utc);
        Assert.Equal("29.12.2026 21:22", LayoutAndExport.Cell(sameDayUtc, ColType.Date));

        var dayRolloverUtc = new DateTime(2026, 12, 29, 22, 15, 0, DateTimeKind.Utc);
        Assert.Equal("30.12.2026 01:15", LayoutAndExport.Cell(dayRolloverUtc, ColType.Date));

        var dtoUtc = new DateTimeOffset(2026, 12, 29, 18, 22, 0, TimeSpan.Zero);
        Assert.Equal("29.12.2026 21:22", LayoutAndExport.Cell(dtoUtc, ColType.Date));

        var unspecified = new DateTime(2026, 12, 29, 21, 22, 0, DateTimeKind.Unspecified);
        Assert.Equal("29.12.2026 21:22", LayoutAndExport.Cell(unspecified, ColType.Date));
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

    [Theory]
    [InlineData("100,50", 100.50)]
    [InlineData("100.50", 100.50)]
    [InlineData("0.125", 0.125)]
    [InlineData("1.250", 1250)]
    [InlineData("12.500", 12500)]
    [InlineData("-1.250", -1250)]
    [InlineData("1.250,50", 1250.50)]
    [InlineData("1,250.50", 1250.50)]
    [InlineData("1.000.000", 1000000)]
    [InlineData("-42,75", -42.75)]
    [InlineData("  5  ", 5)]
    public void ParseNumber_SupportsTurkishCommaAndDotDecimals(string input, double expected)
    {
        Assert.Equal((decimal)expected, GridQueryBuilder.ParseNumber(input));
    }

    [Theory]
    [InlineData("")]
    [InlineData("abc")]
    [InlineData("100,")]
    [InlineData("100.")]
    [InlineData(",50")]
    [InlineData("1.25,50")]
    [InlineData("100,50,25")]
    [InlineData("10 000")]
    public void ParseNumber_RejectsMalformedNumbers(string input)
    {
        Assert.Throws<GridValidationException>(() => GridQueryBuilder.ParseNumber(input));
    }

    [Fact]
    public void NumberFilter_ParsesTurkishDecimalCommaAsDecimalNotThousands()
    {
        var productQb = new GridQueryBuilder(ProductGrid.Definition);
        var built = productQb.BuildWhere(new GridQuery
        {
            Filters = [new FilterSpec { Field = "unitPrice", Op = "lte", Value = "100,50" }]
        });
        Assert.Equal("unit_price <= @p0", built.Where);
        Assert.Single(built.Params);
        Assert.Equal(100.50m, built.Params[0].Value);
    }

    [Fact]
    public void NumberFilter_BindsNativeIntForIntegerColumnsAndHandlesFractionalBounds()
    {
        var gt = _qb.BuildWhere(new GridQuery { Filters = [new FilterSpec { Field = "quantity", Op = "gt", Value = "999" }] });
        Assert.Equal("quantity > @p0", gt.Where);
        Assert.IsType<int>(gt.Params[0].Value);
        Assert.Equal(999, gt.Params[0].Value);

        // Fractional boundary on integer column stays native int without numeric cast
        var gteFrac = _qb.BuildWhere(new GridQuery { Filters = [new FilterSpec { Field = "quantity", Op = "gte", Value = "2,5" }] });
        Assert.Equal("quantity >= @p0", gteFrac.Where);
        Assert.IsType<int>(gteFrac.Params[0].Value);
        Assert.Equal(3, gteFrac.Params[0].Value);

        var eqFrac = _qb.BuildWhere(new GridQuery { Filters = [new FilterSpec { Field = "quantity", Op = "eq", Value = "2,5" }] });
        Assert.Equal("FALSE", eqFrac.Where);
        Assert.Empty(eqFrac.Params);

        var betweenFrac = _qb.BuildWhere(new GridQuery { Filters = [new FilterSpec { Field = "quantity", Op = "between", Value = "2,5", Value2 = "5,5" }] });
        Assert.Equal("quantity BETWEEN @p0 AND @p1", betweenFrac.Where);
        Assert.IsType<int>(betweenFrac.Params[0].Value);
        Assert.Equal(3, betweenFrac.Params[0].Value);
        Assert.Equal(5, betweenFrac.Params[1].Value);
    }

    [Fact]
    public void BindSetPriorityValues_ValidatesAndBindsParameterizedFormValues()
    {
        var prms = new List<NpgsqlParameter>();
        using var doc = JsonDocument.Parse("""{"priority":"Yüksek","note":"  Acil  "}""");
        OrderGrid.BindSetPriorityValues(doc.RootElement, prms);
        Assert.Equal("Yüksek", prms.Single(p => p.ParameterName == "v_priority").Value);
        Assert.Equal("Acil", prms.Single(p => p.ParameterName == "v_note").Value);

        Assert.Throws<GridValidationException>(() => OrderGrid.BindSetPriorityValues(null, []));
        using var bad = JsonDocument.Parse("""{"priority":"Geçersiz"}""");
        Assert.Throws<GridValidationException>(() => OrderGrid.BindSetPriorityValues(bad.RootElement, []));
    }

    [Fact]
    public void BuildBatchedUpdateSql_UsesKeysetCursorAndAvoidsColumnAmbiguity()
    {
        var act = new BulkAction("create-workorder", "wms.operator", "status = 'Tahsis edildi'", "work_order_no = 'WO-' || lpad(id::text, 7, '0')");
        var first = BulkEndpoints.BuildBatchedUpdateSql(OrderGrid.Definition, act, "TRUE", hasCursor: false);
        Assert.DoesNotContain("@b_after", first);
        Assert.Contains("SELECT id AS _bid FROM orders", first);
        Assert.Contains("ORDER BY id ASC LIMIT @b_limit", first);
        Assert.Contains("WHERE id IN (SELECT _bid FROM batch)", first);

        var next = BulkEndpoints.BuildBatchedUpdateSql(OrderGrid.Definition, act, "TRUE", hasCursor: true);
        Assert.Contains("WHERE id > @b_after AND (TRUE)", next);
    }

    [Fact]
    public void GridTokenService_ValidatesSignedTokensAndRejectsTamperedOrExpiredTokens()
    {
        var svc = new GridTokenService("test-signing-key-at-least-32-characters-long!!");
        var token = svc.IssueToken("operator", ["wms.viewer", "wms.operator"], TimeSpan.FromMinutes(30));

        var principal = svc.ValidateToken(token);
        Assert.NotNull(principal);
        Assert.Equal("operator", principal!.UserId);
        Assert.True(principal.HasRole("wms.operator"));
        Assert.False(principal.HasRole("wms.manager"));

        // Tampered payload (attempting role escalation) must fail signature check
        var parts = token.Split('.');
        var forgedPayload = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes("""{"sub":"operator","roles":["wms.manager"],"exp":4102444800}"""))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');
        Assert.Null(svc.ValidateToken($"{parts[0]}.{forgedPayload}.{parts[2]}"));

        // alg:none forgery must be rejected
        var noneHeader = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes("""{"alg":"none","typ":"JWT"}"""))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');
        Assert.Null(svc.ValidateToken($"{noneHeader}.{forgedPayload}."));

        // Wrong signing key must be rejected
        var other = new GridTokenService("different-signing-key-at-least-32-characters!!");
        Assert.Null(other.ValidateToken(token));

        // Expired token must be rejected
        Assert.Null(svc.ValidateToken(token, DateTimeOffset.UtcNow.AddHours(2)));
    }

    [Fact]
    public void ResolveSigningKey_RefusesMissingKeyOutsideDevelopment()
    {
        Assert.Throws<InvalidOperationException>(() => GridTokenService.ResolveSigningKey(null, isDevelopment: false));
        Assert.Throws<InvalidOperationException>(() => GridTokenService.ResolveSigningKey("   ", isDevelopment: false));
        Assert.Throws<InvalidOperationException>(() => GridTokenService.ResolveSigningKey("too-short", isDevelopment: false));

        Assert.Equal(GridTokenService.DevFallbackSigningKey, GridTokenService.ResolveSigningKey(null, isDevelopment: true));

        var prodKey = "prod-signing-key-with-at-least-32-characters-1234";
        Assert.Equal(prodKey, GridTokenService.ResolveSigningKey(prodKey, isDevelopment: false));
    }

    [Fact]
    public void GridAuth_IgnoresClientRoleHeadersAndEnforcesVerifiedPrincipal()
    {
        var unauthCtx = new DefaultHttpContext();
        unauthCtx.Request.Headers["X-Roles"] = "wms.viewer,wms.operator,wms.manager";
        unauthCtx.Request.Headers["X-User"] = "manager";

        var unauthRes = GridAuth.RequireRole(unauthCtx, "wms.viewer");
        Assert.NotNull(unauthRes);
        Assert.Equal(401, ((IStatusCodeHttpResult)unauthRes!).StatusCode);

        // Authenticated viewer trying manager action gets 403 even with spoofed X-Roles header
        var svc = new GridTokenService("test-signing-key-at-least-32-characters-long!!");
        var viewerCtx = new DefaultHttpContext();
        viewerCtx.Request.Headers.Authorization = $"Bearer {svc.IssueToken("viewer", ["wms.viewer"])}";
        viewerCtx.Request.Headers["X-Roles"] = "wms.manager";
        GridAuth.AuthenticateRequest(viewerCtx, svc);

        Assert.Null(GridAuth.RequireRole(viewerCtx, "wms.viewer"));
        var forbiddenRes = GridAuth.RequireRole(viewerCtx, "wms.manager");
        Assert.NotNull(forbiddenRes);
        Assert.Equal(403, ((IStatusCodeHttpResult)forbiddenRes!).StatusCode);
    }

    [Fact]
    public void BuildOrderBy_ReverseProducesExactInverseOrderIncludingNulls()
    {
        var q = new GridQuery
        {
            Sort = [new SortSpec("customerName", "asc"), new SortSpec("orderDate", "desc")]
        };
        Assert.Equal("customer_name COLLATE tr_icu DESC NULLS FIRST, order_date ASC NULLS FIRST, id ASC",
            _qb.BuildOrderBy(q, reverse: true));
    }

    [Fact]
    public void ComputeDeepPagePlan_FlipsSecondHalfAndPreservesExactSliceMath()
    {
        // Last full page of 1,000,000 rows -> OFFSET 0 LIMIT 50 in reverse order
        var lastFull = GridQueryBuilder.ComputeDeepPagePlan(offset: 999_950, pageSize: 50, total: 1_000_000);
        Assert.Equal((50, 0L, true), (lastFull.Take, lastFull.EffectiveOffset, lastFull.Reverse));

        // Partial last page (13,688 rows, page 274 -> 38 rows)
        var lastPartial = GridQueryBuilder.ComputeDeepPagePlan(offset: 13_650, pageSize: 50, total: 13_688);
        Assert.Equal((38, 0L, true), (lastPartial.Take, lastPartial.EffectiveOffset, lastPartial.Reverse));

        // Second-to-last page (13,688 rows, page 273 -> 50 rows at revOffset 38)
        var prevLast = GridQueryBuilder.ComputeDeepPagePlan(offset: 13_600, pageSize: 50, total: 13_688);
        Assert.Equal((50, 38L, true), (prevLast.Take, prevLast.EffectiveOffset, prevLast.Reverse));

        // First-half deep page stays forward
        var firstHalf = GridQueryBuilder.ComputeDeepPagePlan(offset: 200_000, pageSize: 50, total: 1_000_000);
        Assert.Equal((50, 200_000L, false), (firstHalf.Take, firstHalf.EffectiveOffset, firstHalf.Reverse));

        // Past end returns Take=0
        var pastEnd = GridQueryBuilder.ComputeDeepPagePlan(offset: 150, pageSize: 50, total: 100);
        Assert.Equal(0, pastEnd.Take);

        // Verify exact mathematical equivalence on a sample list with NULLs and ties
        var dataset = Enumerable.Range(1, 23).Select(i => (Val: i % 5 == 0 ? (int?)null : i % 4, Id: i)).ToList();
        var forward = dataset
            .OrderBy(x => x.Val is null ? 1 : 0)
            .ThenBy(x => x.Val)
            .ThenByDescending(x => x.Id)
            .ToList();
        var reversed = dataset
            .OrderBy(x => x.Val is null ? 0 : 1)
            .ThenByDescending(x => x.Val)
            .ThenBy(x => x.Id)
            .ToList();
        for (int off = 0; off < forward.Count; off += 5)
        {
            var plan = GridQueryBuilder.ComputeDeepPagePlan(off, 5, forward.Count);
            var expected = forward.Skip(off).Take(5).ToList();
            var actual = plan.Reverse
                ? reversed.Skip((int)plan.EffectiveOffset).Take(plan.Take).Reverse().ToList()
                : forward.Skip((int)plan.EffectiveOffset).Take(plan.Take).ToList();
            Assert.Equal(expected, actual);
        }
    }

    [Fact]
    public void BuildDeferredPageSql_UsesLateRowLookupAndPreservesRowOrder()
    {
        var sqlRev = _qb.BuildDeferredPageSql("TRUE", "order_date ASC NULLS FIRST, id ASC", 50, 0, reverse: true);
        Assert.Contains("WITH _ids AS (SELECT id, row_number() OVER () AS _rn", sqlRev);
        Assert.Contains("LIMIT 50 OFFSET 0", sqlRev);
        Assert.Contains("ORDER BY _p._rn DESC", sqlRev);
    }

    [Theory]
    [InlineData(1, 1, 1)]
    [InlineData(42, 3, 5)]
    [InlineData(999999, 5, 8)]
    [InlineData(10, 0, 0)]
    public void BuildOrderDetailItems_MatchesExactLineCountAndTotalQuantity(long orderId, int lineCount, int totalQty)
    {
        var items = OrderGrid.BuildOrderDetailItems(orderId, lineCount, totalQty);
        Assert.Equal(lineCount, items.Count);
        Assert.Equal(totalQty, items.Sum(x => x.Quantity));
        Assert.All(items, x =>
        {
            Assert.False(string.IsNullOrWhiteSpace(x.Sku));
            Assert.False(string.IsNullOrWhiteSpace(x.ProductName));
            Assert.True(x.Quantity >= 1);
        });
    }
}
