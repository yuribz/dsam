using System.Text.Json;
using System.Text.Json.Serialization;
using Dsam.Api.Endpoints;
using Dsam.Api.Models;
using Dsam.Api.Services;
using Microsoft.AspNetCore.Http.Features;

var builder = WebApplication.CreateBuilder(args);

// Allow uploads up to the asset limit (plus a little room for form overhead).
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = AssetRules.MaxBytes + 1024 * 1024);
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = AssetRules.MaxBytes + 1024 * 1024);

// Enums go over the wire as "raster", "vector", ... so the frontend reads them easily.
builder.Services.ConfigureHttpJsonOptions(o =>
    o.SerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)));

builder.Services.AddSingleton<IAssetStore, AssetStore>();
builder.Services.AddSingleton<IFileConverter, ExternalToolConverter>();

var app = builder.Build();

app.MapGet("/api/health", () => Results.Ok(new { status = "ok" }));
app.MapAssetEndpoints();
app.MapConvertEndpoints();

// Unknown /api routes stay 404 (never the SPA page).
app.MapFallback("/api/{**rest}", () => Results.NotFound());

// Serve the built Angular app (wwwroot) only when it exists: Docker has it, `dotnet run` + `ng serve` does not.
if (Directory.Exists(app.Environment.WebRootPath))
{
    app.UseDefaultFiles();
    app.UseStaticFiles();
    app.MapFallbackToFile("index.html");
}

app.Run();
