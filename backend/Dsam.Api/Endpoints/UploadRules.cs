using Dsam.Api.Models;

namespace Dsam.Api.Endpoints;

/// <summary>Checks an uploaded file before it is stored or converted.</summary>
internal static class UploadRules
{
    /// <summary>Returns the message to send back, or null when the file is acceptable.</summary>
    public static string? Validate(IFormFile? file)
    {
        if (file is null || file.Length == 0) return "A non-empty file is required.";
        if (file.Length > AssetRules.MaxBytes) return $"Files are limited to {AssetRules.MaxBytes / 1024 / 1024} MB.";
        return null;
    }
}
