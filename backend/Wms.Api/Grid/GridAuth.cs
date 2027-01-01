using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Wms.Api.Grid;

public sealed record GridPrincipal(string UserId, IReadOnlySet<string> Roles)
{
    public bool HasRole(string role) => Roles.Contains(role);
}

public sealed record DemoAccount(string Username, string Password, string DisplayName, string[] Roles);
public sealed record LoginRequest(string Username, string Password);

/// <summary>
/// Zero-dependency HMAC-SHA256 JWT issuer and verifier.
/// Identity and roles are established exclusively from server-signed Bearer tokens,
/// never from client-controlled headers like X-Roles or X-User.
/// </summary>
public sealed class GridTokenService
{
    private const string PrincipalItemKey = "__GridPrincipal";
    private readonly byte[] _key;

    public static readonly IReadOnlyDictionary<string, DemoAccount> DemoAccounts =
        new Dictionary<string, DemoAccount>(StringComparer.Ordinal)
        {
            ["manager"] = new("manager", "manager123", "Yönetici", ["wms.viewer", "wms.operator", "wms.manager"]),
            ["operator"] = new("operator", "operator123", "Operatör", ["wms.viewer", "wms.operator"]),
            ["viewer"] = new("viewer", "viewer123", "İzleyici", ["wms.viewer"]),
            ["guest"] = new("guest", "guest123", "Yetkisiz", []),
            ["layout-a"] = new("layout-a", "layout123", "Test Kullanıcı A", ["wms.viewer"]),
            ["layout-b"] = new("layout-b", "layout123", "Test Kullanıcı B", ["wms.viewer"]),
        };

    public const string DevFallbackSigningKey = "wms-dev-signing-key-change-in-production-32bytes-minimum-2026!";

    /// <summary>
    /// Resolves the JWT signing key. Outside Development, an explicit Auth:SigningKey (>= 32 chars) is mandatory;
    /// refusing to start prevents accepting forged tokens signed with a hardcoded development key.
    /// </summary>
    public static string ResolveSigningKey(string? configuredKey, bool isDevelopment)
    {
        if (!string.IsNullOrWhiteSpace(configuredKey))
        {
            if (configuredKey.Length < 32)
                throw new InvalidOperationException("Auth:SigningKey must be at least 32 characters.");
            return configuredKey;
        }
        if (isDevelopment) return DevFallbackSigningKey;
        throw new InvalidOperationException("Auth:SigningKey is required outside the Development environment.");
    }

    public GridTokenService(string signingKey)
    {
        if (string.IsNullOrWhiteSpace(signingKey) || signingKey.Length < 32)
            throw new InvalidOperationException("Auth:SigningKey must be at least 32 characters.");
        _key = Encoding.UTF8.GetBytes(signingKey);
    }

    public DemoAccount? AuthenticateDemo(string? username, string? password)
    {
        if (string.IsNullOrWhiteSpace(username) || password is null) return null;
        if (!DemoAccounts.TryGetValue(username.Trim(), out var acc)) return null;
        var a = Encoding.UTF8.GetBytes(acc.Password);
        var b = Encoding.UTF8.GetBytes(password);
        return a.Length == b.Length && CryptographicOperations.FixedTimeEquals(a, b) ? acc : null;
    }

    public string IssueToken(string userId, IEnumerable<string> roles, TimeSpan? ttl = null)
    {
        var now = DateTimeOffset.UtcNow;
        var exp = now.Add(ttl ?? TimeSpan.FromHours(8)).ToUnixTimeSeconds();
        var headerJson = """{"alg":"HS256","typ":"JWT"}""";
        var payloadJson = JsonSerializer.Serialize(new
        {
            sub = userId,
            roles = roles.Distinct(StringComparer.Ordinal).ToArray(),
            iat = now.ToUnixTimeSeconds(),
            exp,
        });
        var header = Base64UrlEncode(Encoding.UTF8.GetBytes(headerJson));
        var payload = Base64UrlEncode(Encoding.UTF8.GetBytes(payloadJson));
        var sig = Base64UrlEncode(Sign($"{header}.{payload}"));
        return $"{header}.{payload}.{sig}";
    }

    public GridPrincipal? ValidateToken(string? token, DateTimeOffset? nowOverride = null)
    {
        if (string.IsNullOrWhiteSpace(token)) return null;
        var parts = token.Split('.');
        if (parts.Length != 3) return null;

        try
        {
            var headerBytes = Base64UrlDecode(parts[0]);
            using (var hDoc = JsonDocument.Parse(headerBytes))
            {
                if (!hDoc.RootElement.TryGetProperty("alg", out var alg) || alg.GetString() != "HS256")
                    return null;
            }

            var providedSig = Base64UrlDecode(parts[2]);
            var expectedSig = Sign($"{parts[0]}.{parts[1]}");
            if (providedSig.Length != expectedSig.Length || !CryptographicOperations.FixedTimeEquals(providedSig, expectedSig))
                return null;

            var payloadBytes = Base64UrlDecode(parts[1]);
            using var pDoc = JsonDocument.Parse(payloadBytes);
            var root = pDoc.RootElement;

            if (!root.TryGetProperty("sub", out var subEl) || subEl.ValueKind != JsonValueKind.String)
                return null;
            var userId = subEl.GetString();
            if (string.IsNullOrWhiteSpace(userId) || userId.Length > 100) return null;

            if (!root.TryGetProperty("exp", out var expEl) || !expEl.TryGetInt64(out var exp))
                return null;
            var nowUnix = (nowOverride ?? DateTimeOffset.UtcNow).ToUnixTimeSeconds();
            if (nowUnix > exp) return null;

            var roles = new HashSet<string>(StringComparer.Ordinal);
            if (root.TryGetProperty("roles", out var rolesEl) && rolesEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var r in rolesEl.EnumerateArray())
                    if (r.ValueKind == JsonValueKind.String && r.GetString() is { Length: > 0 } rs)
                        roles.Add(rs);
            }
            return new GridPrincipal(userId, roles);
        }
        catch
        {
            return null;
        }
    }

    private byte[] Sign(string data)
    {
        using var hmac = new HMACSHA256(_key);
        return hmac.ComputeHash(Encoding.UTF8.GetBytes(data));
    }

    private static string Base64UrlEncode(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static byte[] Base64UrlDecode(string s)
    {
        var padded = s.Replace('-', '+').Replace('_', '/');
        switch (padded.Length % 4)
        {
            case 2: padded += "=="; break;
            case 3: padded += "="; break;
        }
        return Convert.FromBase64String(padded);
    }

    internal static void SetPrincipal(HttpContext http, GridPrincipal principal) =>
        http.Items[PrincipalItemKey] = principal;

    internal static GridPrincipal? GetPrincipal(HttpContext http) =>
        http.Items.TryGetValue(PrincipalItemKey, out var obj) ? obj as GridPrincipal : null;
}

public static class GridAuth
{
    public static void AuthenticateRequest(HttpContext http, GridTokenService tokens)
    {
        var authHeader = http.Request.Headers.Authorization.FirstOrDefault();
        if (!string.IsNullOrEmpty(authHeader) && authHeader.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
        {
            var token = authHeader["Bearer ".Length..].Trim();
            var principal = tokens.ValidateToken(token);
            if (principal is not null) GridTokenService.SetPrincipal(http, principal);
        }
    }

    public static void UseGridAuth(this IApplicationBuilder app, GridTokenService tokens)
    {
        app.Use(async (http, next) =>
        {
            AuthenticateRequest(http, tokens);
            await next();
        });
    }

    public static void MapGridAuth(this IEndpointRouteBuilder app, GridTokenService tokens)
    {
        var g = app.MapGroup("/api/auth").WithTags("Auth");

        g.MapPost("/login", (LoginRequest req) =>
        {
            var acc = tokens.AuthenticateDemo(req.Username, req.Password);
            if (acc is null)
                return Results.Json(new { error = "Geçersiz kullanıcı adı veya parola" }, statusCode: 401);
            var ttl = TimeSpan.FromHours(8);
            var token = tokens.IssueToken(acc.Username, acc.Roles, ttl);
            return Results.Ok(new
            {
                token,
                user = acc.Username,
                displayName = acc.DisplayName,
                roles = acc.Roles,
                expiresAt = DateTimeOffset.UtcNow.Add(ttl),
            });
        });

        g.MapGet("/me", (HttpContext http) =>
        {
            var principal = GridTokenService.GetPrincipal(http);
            if (principal is null)
                return Results.Json(new { error = "Oturum gerekli" }, statusCode: 401);
            return Results.Ok(new { user = principal.UserId, roles = principal.Roles.ToArray() });
        });
    }

    /// <summary>Verifies server-authenticated identity and required role; returns 401/403 IResult on failure or null when allowed.</summary>
    public static IResult? RequireRole(HttpContext http, string role) =>
        RequireUser(http, role, out _);

    /// <summary>Verifies server-authenticated identity and required role, exposing the verified principal (sub + roles).</summary>
    public static IResult? RequireUser(HttpContext http, string role, out GridPrincipal? principal)
    {
        principal = GridTokenService.GetPrincipal(http);
        if (principal is null)
            return Results.Json(new { error = "Oturum gerekli" }, statusCode: 401);
        if (!principal.HasRole(role))
            return Results.Json(new { error = "Bu işlem için yetkiniz yok" }, statusCode: 403);
        return null;
    }
}
