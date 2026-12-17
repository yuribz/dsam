namespace Dsam.Api.Models;

/// <summary>Which file types each asset kind accepts, and their MIME types.</summary>
public static class AssetRules
{
    public const long MaxBytes = 50 * 1024 * 1024;

    public const long MaxRequestBytes = MaxBytes + 1024 * 1024; // room for form overhead

    private static readonly Dictionary<AssetKind, Dictionary<string, string>> Allowed = new()
    {
        [AssetKind.Raster] = new(StringComparer.OrdinalIgnoreCase)
        {
            [".png"] = "image/png",
            [".jpg"] = "image/jpeg",
            [".webp"] = "image/webp",
        },
        [AssetKind.Pixel] = new(StringComparer.OrdinalIgnoreCase)
        {
            [".png"] = "image/png",
        },
        [AssetKind.Vector] = new(StringComparer.OrdinalIgnoreCase)
        {
            [".svg"] = "image/svg+xml",
        },
        [AssetKind.Audio] = new(StringComparer.OrdinalIgnoreCase)
        {
            [".webm"] = "audio/webm",
            [".wav"] = "audio/wav",
            [".ogg"] = "audio/ogg",
            [".mp3"] = "audio/mpeg",
        },
        [AssetKind.Model] = new(StringComparer.OrdinalIgnoreCase)
        {
            [".glb"] = "model/gltf-binary",
        },
    };

    public static bool IsAllowed(AssetKind kind, string extension) =>
        Allowed[kind].ContainsKey(extension);

    public static string ContentTypeFor(AssetKind kind, string extension) =>
        Allowed[kind].TryGetValue(extension, out var type) ? type : "application/octet-stream";

    public static string ExtensionOf(string fileName) =>
        Path.GetExtension(fileName).ToLowerInvariant();
}
