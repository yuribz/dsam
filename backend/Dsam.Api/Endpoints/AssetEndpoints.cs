using Dsam.Api.Models;
using Dsam.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace Dsam.Api.Endpoints;

public sealed record CreateAssetForm(string? Name, AssetKind Kind, IFormFile File);

public sealed record UpdateAssetForm(string? Name, IFormFile? File);

/// <summary>The asset library: list, read, upload, rename or replace, and delete.</summary>
public static class AssetEndpoints
{
    public static RouteGroupBuilder MapAssetEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/assets").WithTags("Assets");

        group.MapGet("/", ListAssets);
        group.MapGet("/{id:guid}", GetAsset);
        group.MapGet("/{id:guid}/file", DownloadFile);
        group.MapPost("/", CreateAsset).DisableAntiforgery();
        group.MapPut("/{id:guid}", UpdateAsset).DisableAntiforgery();
        group.MapDelete("/{id:guid}", DeleteAsset);

        return group;
    }

    // GET /api/assets?kind=raster
    private static IResult ListAssets(IAssetStore store, string? kind)
    {
        // Query strings are case-sensitive for enum binding, so parse it ourselves.
        if (string.IsNullOrEmpty(kind)) return Results.Ok(store.List(null));
        if (!Enum.TryParse<AssetKind>(kind, ignoreCase: true, out var parsed))
            return ApiErrors.BadRequest($"Unknown kind '{kind}'.");
        return Results.Ok(store.List(parsed));
    }

    private static IResult GetAsset(Guid id, IAssetStore store) =>
        store.Get(id) is { } asset ? Results.Ok(asset) : Results.NotFound();

    // GET /api/assets/{id}/file  -> the raw bytes, with the right Content-Type
    private static IResult DownloadFile(Guid id, IAssetStore store)
    {
        var asset = store.Get(id);
        if (asset is null) return Results.NotFound();

        return Results.File(
            store.FilePath(asset),
            AssetRules.ContentTypeFor(asset.Kind, asset.Extension),
            enableRangeProcessing: true);
    }

    // POST /api/assets   (multipart: name, kind, file)
    private static async Task<IResult> CreateAsset([FromForm] CreateAssetForm form, IAssetStore store)
    {
        var error = UploadRules.Validate(form.File);
        if (error is not null) return ApiErrors.BadRequest(error);

        var extension = AssetRules.ExtensionOf(form.File.FileName);
        if (!AssetRules.IsAllowed(form.Kind, extension))
            return ApiErrors.BadRequest($"{extension} is not allowed for {form.Kind} assets.");

        var name = string.IsNullOrWhiteSpace(form.Name)
            ? Path.GetFileNameWithoutExtension(form.File.FileName)
            : form.Name.Trim();

        await using var stream = form.File.OpenReadStream();
        var asset = await store.CreateAsync(name, form.Kind, extension, stream);
        return Results.Created($"/api/assets/{asset.Id}", asset);
    }

    // PUT /api/assets/{id}   (multipart: name?, file?) - rename and/or replace the bytes
    private static async Task<IResult> UpdateAsset(Guid id, [FromForm] UpdateAssetForm form, IAssetStore store)
    {
        if (form.File is null)
            return OkOrNotFound(await store.UpdateAsync(id, form.Name, extension: null, content: null));

        var error = UploadRules.Validate(form.File);
        if (error is not null) return ApiErrors.BadRequest(error);

        var existing = store.Get(id);
        if (existing is null) return Results.NotFound();

        var extension = AssetRules.ExtensionOf(form.File.FileName);
        if (!AssetRules.IsAllowed(existing.Kind, extension))
            return ApiErrors.BadRequest($"{extension} is not allowed for {existing.Kind} assets.");

        await using var stream = form.File.OpenReadStream();
        return OkOrNotFound(await store.UpdateAsync(id, form.Name, extension, stream));
    }

    // DELETE /api/assets/{id}
    private static async Task<IResult> DeleteAsset(Guid id, IAssetStore store) =>
        await store.DeleteAsync(id) ? Results.NoContent() : Results.NotFound();

    private static IResult OkOrNotFound(Asset? asset) =>
        asset is null ? Results.NotFound() : Results.Ok(asset);
}
