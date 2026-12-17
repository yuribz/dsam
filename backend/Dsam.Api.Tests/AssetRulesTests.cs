using Dsam.Api.Models;
using Xunit;

namespace Dsam.Api.Tests;

public sealed class AssetRulesTests
{
    [Theory]
    [InlineData(AssetKind.Raster, ".png")]
    [InlineData(AssetKind.Raster, ".jpg")]
    [InlineData(AssetKind.Raster, ".webp")]
    [InlineData(AssetKind.Pixel, ".png")]
    [InlineData(AssetKind.Vector, ".svg")]
    [InlineData(AssetKind.Audio, ".mp3")]
    [InlineData(AssetKind.Model, ".glb")]
    public void IsAllowed_accepts_the_listed_extension_for_its_kind(AssetKind kind, string extension)
    {
        Assert.True(AssetRules.IsAllowed(kind, extension));
    }

    [Fact]
    public void IsAllowed_rejects_an_svg_for_a_raster_asset()
    {
        Assert.False(AssetRules.IsAllowed(AssetKind.Raster, ".svg"));
    }

    [Fact]
    public void IsAllowed_rejects_a_png_for_a_model_asset()
    {
        Assert.False(AssetRules.IsAllowed(AssetKind.Model, ".png"));
    }

    [Fact]
    public void IsAllowed_ignores_extension_case()
    {
        Assert.True(AssetRules.IsAllowed(AssetKind.Raster, ".PNG"));
    }

    [Fact]
    public void ContentTypeFor_a_known_extension_returns_its_mime_type()
    {
        Assert.Equal("image/png", AssetRules.ContentTypeFor(AssetKind.Raster, ".png"));
    }

    [Fact]
    public void ContentTypeFor_an_unknown_extension_returns_octet_stream()
    {
        Assert.Equal("application/octet-stream", AssetRules.ContentTypeFor(AssetKind.Raster, ".exe"));
    }

    [Fact]
    public void ExtensionOf_lowercases_the_extension()
    {
        Assert.Equal(".jpg", AssetRules.ExtensionOf("Holiday Photo.JPG"));
    }

    [Fact]
    public void ExtensionOf_a_file_without_an_extension_returns_empty()
    {
        Assert.Equal(string.Empty, AssetRules.ExtensionOf("README"));
    }
}
