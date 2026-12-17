using Dsam.Api.Endpoints;
using Dsam.Api.Models;
using Dsam.Api.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http.Features;

namespace Dsam.Api;

/// <summary>Builds the app. Shared by the web server (Program.cs) and the desktop shell (Dsam.Desktop).</summary>
public static class DsamApp
{
    /// <param name="options">Command line, content root and web root.</param>
    /// <param name="guard">Middleware that must run before any API route or static file.</param>
    /// <param name="envFolder">A folder to look in for .env before the usual places.</param>
    public static WebApplication Build(
        WebApplicationOptions options,
        Func<HttpContext, RequestDelegate, Task>? guard = null,
        string? envFolder = null)
    {
        var builder = WebApplication.CreateBuilder(options);
        DotEnv.AddTo(builder.Configuration, builder.Environment.ContentRootPath, envFolder);

        // Uploads may be as large as an asset, plus a little room for the form around it.
        builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = AssetRules.MaxRequestBytes);
        builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = AssetRules.MaxRequestBytes);

        // Enums go over the wire as "raster", "vector", ... so the frontend reads them easily.
        builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.Converters.Add(JsonDefaults.EnumsAsCamelCase()));

        builder.Services.AddSingleton<Database>();
        builder.Services.AddSingleton<IAssetStore, AssetStore>();
        builder.Services.AddSingleton<IFileConverter, ExternalToolConverter>();
        AddAuth(builder.Services);

        var app = builder.Build();

        // Fail now, with a readable message, if JWT_SECRET is missing, and not on the first request.
        app.Services.GetRequiredService<AuthSettings>();

        if (guard is not null) app.Use(guard);
        app.UseAuthentication();
        app.UseAuthorization();

        app.MapGet("/api/health", () => Results.Ok(new { status = "ok" }));
        app.MapAuthEndpoints();
        app.MapAssetEndpoints().RequireAuthorization();
        app.MapConvertEndpoints(); // open to guests: exporting needs no account

        // Unknown /api routes stay 404 (never the SPA page).
        app.MapFallback("/api/{**rest}", () => Results.NotFound());

        // Serve the built Angular app (wwwroot) only when it exists: Docker and the desktop app have it,
        // `dotnet run` + `ng serve` does not.
        if (Directory.Exists(app.Environment.WebRootPath))
        {
            app.UseDefaultFiles();
            app.UseStaticFiles();
            app.MapFallbackToFile("index.html");
        }

        return app;
    }

    private static void AddAuth(IServiceCollection services)
    {
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<AuthSettings>();
        services.AddSingleton<UserStore>();
        services.AddSingleton<LoginCodes>();
        services.AddSingleton<SessionTokens>();
        services.AddSingleton<IEmailSender, SmtpEmailSender>();

        services.AddAuthorization();
        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer();
        services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme)
            .Configure<AuthSettings>((jwt, settings) =>
            {
                jwt.MapInboundClaims = false; // keep "sub" and "email" under those names
                jwt.TokenValidationParameters = SessionTokens.ValidationFor(settings);
                jwt.Events = new JwtBearerEvents
                {
                    // The token travels in a cookie, not in the Authorization header.
                    OnMessageReceived = context =>
                    {
                        context.Token = context.Request.Cookies[SessionTokens.CookieName];
                        return Task.CompletedTask;
                    },
                };
            });
    }
}
