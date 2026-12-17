using System.Security.Claims;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Dsam.Api.Services;

/// <summary>
/// The JWT that says who is making a request. Its payload holds the user's id (sub), their email unless they are a
/// guest, and when the token stops working (exp).
/// </summary>
public sealed class SessionTokens(AuthSettings settings, TimeProvider clock)
{
    public const string CookieName = "dsam-session";
    public static readonly TimeSpan Lifetime = TimeSpan.FromDays(30);

    private const string Issuer = "dsam";

    public string Create(User user)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = Issuer,
            Audience = Issuer,
            Subject = new ClaimsIdentity(ClaimsFor(user)),
            IssuedAt = now,
            NotBefore = now,
            Expires = now + Lifetime,
            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(settings.Key), SecurityAlgorithms.HmacSha256),
        });
    }

    private static IEnumerable<Claim> ClaimsFor(User user)
    {
        yield return new Claim("sub", user.Id.ToString());
        if (user.Email is not null) yield return new Claim("email", user.Email);
    }

    /// <summary>What a token must satisfy to be accepted.</summary>
    public static TokenValidationParameters ValidationFor(AuthSettings settings) => new()
    {
        ValidIssuer = Issuer,
        ValidAudience = Issuer,
        IssuerSigningKey = new SymmetricSecurityKey(settings.Key),
        ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
        RequireExpirationTime = true,
        ClockSkew = TimeSpan.Zero,
    };
}

/// <summary>Reads the signed-in user out of a request that has passed authentication.</summary>
public static class UserClaims
{
    public static Guid UserId(this ClaimsPrincipal principal) => Guid.Parse(principal.FindFirstValue("sub")!);

    /// <summary>The user's address, or null for a guest.</summary>
    public static string? Email(this ClaimsPrincipal principal) => principal.FindFirstValue("email");

    public static bool IsGuest(this ClaimsPrincipal principal) =>
        principal.Identity?.IsAuthenticated == true && principal.Email() is null;
}
