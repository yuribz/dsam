namespace Dsam.Api.Models;

public enum AssetKind
{
    Raster,
    Vector,
    Audio,
    Model,
    Pixel
}

/// <summary>Metadata for one asset. The bytes live on disk as {Id}{Extension}.</summary>
public sealed record Asset(
    Guid Id,
    string Name,
    AssetKind Kind,
    string Extension,
    long Size,
    DateTime CreatedUtc,
    DateTime UpdatedUtc);
