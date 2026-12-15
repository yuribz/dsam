using Dsam.Api.Models;
using Dsam.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace Dsam.Api.Endpoints;

public sealed record CreateAssetForm(string? Name, AssetKind Kind, IFormFile File);

public sealed record UpdateAssetForm(string? Name, IFormFile? File);

public static class AssetEndpoints
{
    public static RouteGroupBuilder MapAssetEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/assets").WithTags("Assets");

        // GET /api/assets?kind=raster
        group.MapGet("/", (IAssetStore store, string? kind) =>
        {
            // Query strings are case-sensitive for enum binding, so parse it ourselves.
            if (string.IsNullOrEmpty(kind)) return Results.Ok(store.List(null));
            if (!Enum.TryParse<AssetKind>(kind, ignoreCase: true, out var parsed))
                return Results.BadRequest(new { error = $"Unknown kind '{kind}'." });
            return Results.Ok(store.List(parsed));
        });

        group.MapGet("/{id:guid}", (Guid id, IAssetStore store) =>
            store.Get(id) is { } asset ? Results.Ok(asset) : Results.NotFound());

        // GET /api/assets/{id}/file  -> the raw bytes, with the right Content-Type
        group.MapGet("/{id:guid}/file", (Guid id, IAssetStore store) =>
        {
            var asset = store.Get(id);
            if (asset is null) return Results.NotFound();

            return Results.File(
                store.FilePath(asset),
                AssetRules.ContentTypeFor(asset.Kind, asset.Extension),
                enableRangeProcessing: true);
        });

        // POST /api/assets   (multipart: name, kind, file)
        group.MapPost("/", async (
            [FromForm] CreateAssetForm form,
            IAssetStore store) =>
        {
            var error = Validate(form.File);
            if (error is not null) return Results.BadRequest(new { error });

            var extension = AssetRules.ExtensionOf(form.File.FileName);
            if (!AssetRules.IsAllowed(form.Kind, extension))
                return Results.BadRequest(new { error = $"{extension} is not allowed for {form.Kind} assets." });

            var name = string.IsNullOrWhiteSpace(form.Name)
                ? Path.GetFileNameWithoutExtension(form.File.FileName)
                : form.Name.Trim();

            await using var stream = form.File.OpenReadStream();
            var asset = await store.CreateAsync(name, form.Kind, extension, stream);
            return Results.Created($"/api/assets/{asset.Id}", asset);
        }).DisableAntiforgery();

        // PUT /api/assets/{id}   (multipart: name?, file?) - rename and/or replace the bytes
        group.MapPut("/{id:guid}", async (
            Guid id,
            [FromForm] UpdateAssetForm form,
            IAssetStore store) =>
        {
            string? extension = null;
            Stream? stream = null;

            if (form.File is not null)
            {
                var error = Validate(form.File);
                if (error is not null) return Results.BadRequest(new { error });

                var existing = store.Get(id);
                if (existing is null) return Results.NotFound();

                extension = AssetRules.ExtensionOf(form.File.FileName);
                if (!AssetRules.IsAllowed(existing.Kind, extension))
                    return Results.BadRequest(new { error = $"{extension} is not allowed for {existing.Kind} assets." });

                stream = form.File.OpenReadStream();
            }

            try
            {
                var updated = await store.UpdateAsync(id, form.Name, extension, stream);
                return updated is null ? Results.NotFound() : Results.Ok(updated);
            }
            finally
            {
                if (stream is not null) await stream.DisposeAsync();
            }
        }).DisableAntiforgery();

        group.MapDelete("/{id:guid}", async (Guid id, IAssetStore store) =>
            await store.DeleteAsync(id) ? Results.NoContent() : Results.NotFound());

        return group;
    }

    private static string? Validate(IFormFile? file)
    {
        if (file is null || file.Length == 0) return "A non-empty file is required.";
        if (file.Length > AssetRules.MaxBytes) return $"Files are limited to {AssetRules.MaxBytes / 1024 / 1024} MB.";
        return null;
    }
}
