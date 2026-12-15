using Dsam.Api.Models;
using Dsam.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace Dsam.Api.Endpoints;

public sealed record ConvertForm(IFormFile File);

public static class ConvertEndpoints
{
    public static RouteGroupBuilder MapConvertEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/convert").WithTags("Convert");

        // What can this server do right now? The UI uses this to enable/disable export choices.
        // { model: {available, formats, inputs}, image: {...}, audio: {...} }
        group.MapGet("/capabilities", async (IFileConverter converter, CancellationToken ct) =>
        {
            var result = new Dictionary<string, ConverterStatus>();
            foreach (var kind in converter.Kinds)
                result[kind] = await converter.StatusAsync(kind, ct);
            return result;
        });

        // POST /api/convert/{model|image|audio}?to=<format>   (multipart: file)
        // Returns the converted file. Stateless: nothing is saved to the asset library.
        group.MapPost("/{kind}", async (
            string kind,
            string to,
            [FromForm] ConvertForm form,
            IFileConverter converter,
            CancellationToken ct) =>
        {
            if (!converter.TryGetSpec(kind, out var spec))
                return Results.NotFound(new { error = $"Unknown conversion kind '{kind}'." });
            if (form.File is null || form.File.Length == 0)
                return Results.BadRequest(new { error = "A non-empty file is required." });
            if (form.File.Length > AssetRules.MaxBytes)
                return Results.BadRequest(new { error = $"Files are limited to {AssetRules.MaxBytes / 1024 / 1024} MB." });

            try
            {
                await using var stream = form.File.OpenReadStream();
                var result = await converter.ConvertAsync(spec.Kind, stream, AssetRules.ExtensionOf(form.File.FileName), to, ct);
                return Results.File(result.Bytes, result.ContentType, $"converted.{result.Extension}");
            }
            catch (ConversionException ex)
            {
                return Results.Json(new { error = ex.Message }, statusCode: ex.StatusCode);
            }
        }).DisableAntiforgery();

        return group;
    }
}
