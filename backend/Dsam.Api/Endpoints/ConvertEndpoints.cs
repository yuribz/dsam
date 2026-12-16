using Dsam.Api.Models;
using Dsam.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace Dsam.Api.Endpoints;

public sealed record ConvertForm(IFormFile File);

/// <summary>Converts uploaded files on the server. Nothing is saved to the asset library.</summary>
public static class ConvertEndpoints
{
    public static RouteGroupBuilder MapConvertEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/convert").WithTags("Convert");

        group.MapGet("/capabilities", GetCapabilities);
        group.MapPost("/{kind}", ConvertFile).DisableAntiforgery();

        return group;
    }

    // What can this server do right now? The UI uses this to enable/disable export choices.
    // { model: {available, formats, inputs}, image: {...}, audio: {...} }
    private static async Task<Dictionary<string, ConverterStatus>> GetCapabilities(IFileConverter converter, CancellationToken ct)
    {
        var result = new Dictionary<string, ConverterStatus>();
        foreach (var kind in converter.Kinds)
            result[kind] = await converter.StatusAsync(kind, ct);
        return result;
    }

    // POST /api/convert/{model|image|audio}?to=<format>   (multipart: file)
    // Returns the converted file. Stateless: nothing is saved to the asset library.
    private static async Task<IResult> ConvertFile(
        string kind,
        string to,
        [FromForm] ConvertForm form,
        IFileConverter converter,
        CancellationToken ct)
    {
        if (!converter.TryGetSpec(kind, out var spec))
            return ApiErrors.NotFound($"Unknown conversion kind '{kind}'.");

        var error = UploadRules.Validate(form.File);
        if (error is not null) return ApiErrors.BadRequest(error);

        try
        {
            await using var stream = form.File.OpenReadStream();
            var result = await converter.ConvertAsync(spec.Kind, stream, AssetRules.ExtensionOf(form.File.FileName), to, ct);
            return Results.File(result.Bytes, result.ContentType, $"converted.{result.Extension}");
        }
        catch (ConversionException ex)
        {
            return ApiErrors.Status(ex.Message, ex.StatusCode);
        }
    }
}
