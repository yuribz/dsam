using System.Security.Claims;
using Dsam.Api.Models;
using Dsam.Api.Services;

namespace Dsam.Api.Endpoints;

public sealed record RequestCodeBody(string? Email);

public sealed record VerifyCodeBody(string? Email, string? Code);

/// <summary>Who the session belongs to. Email is null for a guest.</summary>
public sealed record SessionInfo(string? Email);

/// <summary>Guest sessions, signing in with an emailed code, and signing out.</summary>
public static class AuthEndpoints
{
    public static RouteGroupBuilder MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/auth").WithTags("Auth");

        group.MapPost("/guest", StartGuestSession);
        group.MapPost("/request-code", RequestCode);
        group.MapPost("/verify", Verify);
        group.MapPost("/logout", Logout);
        group.MapGet("/me", Me).RequireAuthorization();

        return group;
    }

    // POST /api/auth/guest  -> makes sure the browser has a session, giving it a guest one if it has none
    private static SessionInfo StartGuestSession(HttpContext context, ClaimsPrincipal current, UserStore users, SessionTokens tokens)
    {
        if (current.Identity?.IsAuthenticated == true) return new(current.Email());

        // No Max-Age: a session cookie, which the browser forgets when it closes.
        context.Response.Cookies.Append(SessionTokens.CookieName, tokens.Create(users.CreateGuest()), CookieOptionsFor(context));
        return new(Email: null);
    }

    // POST /api/auth/request-code   { email }
    private static async Task<IResult> RequestCode(
        RequestCodeBody body,
        LoginCodes codes,
        IEmailSender sender,
        ILoggerFactory loggers,
        CancellationToken ct)
    {
        if (UserStore.NormalizeEmail(body.Email) is not { } email)
            return ApiErrors.BadRequest("Enter a valid email address.");

        if (codes.TryCreate(email) is not { } code)
            return ApiErrors.Status("Too many codes requested. Wait a while and try again.", StatusCodes.Status429TooManyRequests);

        try
        {
            await sender.SendLoginCodeAsync(email, code, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // The details may name the mail server or its settings, so they go to the log and not to the caller.
            loggers.CreateLogger(typeof(AuthEndpoints)).LogError(ex, "Could not send a sign-in code");
            return ApiErrors.Status("The code could not be emailed. Try again later.", StatusCodes.Status503ServiceUnavailable);
        }
        return Results.NoContent();
    }

    // POST /api/auth/verify   { email, code }  -> sets the session cookie
    private static async Task<IResult> Verify(
        VerifyCodeBody body,
        HttpContext context,
        ClaimsPrincipal current,
        LoginCodes codes,
        UserStore users,
        IAssetStore assets,
        SessionTokens tokens,
        AuthSettings settings)
    {
        if (UserStore.NormalizeEmail(body.Email) is not { } email || !codes.TryRedeem(email, body.Code?.Trim() ?? ""))
            return ApiErrors.BadRequest("That code is wrong or has expired.");

        var user = users.GetOrCreate(email);
        if (email == settings.LegacyAssetsOwner)
            await assets.ClaimUnownedAsync(user.Id);
        if (current.IsGuest())
            await assets.TransferAsync(current.UserId(), user.Id, StorageLimits.Account); // keep what they saved before signing in

        var options = CookieOptionsFor(context);
        options.MaxAge = SessionTokens.Lifetime;
        context.Response.Cookies.Append(SessionTokens.CookieName, tokens.Create(user), options);
        return Results.Ok(new SessionInfo(email));
    }

    // POST /api/auth/logout
    private static IResult Logout(HttpContext context)
    {
        context.Response.Cookies.Delete(SessionTokens.CookieName, CookieOptionsFor(context));
        return Results.NoContent();
    }

    // GET /api/auth/me   -> who the cookie says you are, or 401
    private static SessionInfo Me(ClaimsPrincipal user) => new(user.Email());

    /// <summary>Hidden from scripts, and never sent with requests that other sites start.</summary>
    private static CookieOptions CookieOptionsFor(HttpContext context) => new()
    {
        HttpOnly = true,
        SameSite = SameSiteMode.Strict,
        Secure = context.Request.IsHttps,
        Path = "/",
    };
}
