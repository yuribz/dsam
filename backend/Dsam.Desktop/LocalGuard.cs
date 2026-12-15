using System.Security.Cryptography;
using Microsoft.AspNetCore.Http;

namespace Dsam.Desktop;

/// <summary>
/// The server listens on loopback, which any web page or program on this machine can reach. Only the window
/// we open may use it: it is given a random token at launch and keeps it as a cookie.
/// </summary>
internal sealed class LocalGuard
{
    private const string CookieName = "dsam-token";

    public string Token { get; } = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));

    public Task InvokeAsync(HttpContext context, RequestDelegate next)
    {
        var request = context.Request;
        var host = $"127.0.0.1:{context.Connection.LocalPort}";
        var origin = request.Headers.Origin.ToString();

        // Host check stops DNS rebinding; Origin check stops pages served from other local ports.
        if (request.Host.Value != host || (origin.Length > 0 && origin != $"http://{host}"))
            return Reject(context);

        if (request.Path == "/" && request.Query["token"] == Token)
        {
            context.Response.Cookies.Append(CookieName, Token,
                new CookieOptions { HttpOnly = true, SameSite = SameSiteMode.Strict });
            // Readable by the page: tells the frontend to save downloads through the desktop app.
            context.Response.Cookies.Append("dsam-desktop", "1", new CookieOptions { SameSite = SameSiteMode.Strict });
            context.Response.Redirect("/");
            return Task.CompletedTask;
        }

        return request.Cookies[CookieName] == Token ? next(context) : Reject(context);
    }

    private static Task Reject(HttpContext context)
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        return Task.CompletedTask;
    }
}
