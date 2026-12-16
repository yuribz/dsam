using Dsam.Api.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Dsam.Api.Tests;

/// <summary>
/// The error paths of ConvertAsync. Each one is rejected before any external program would run,
/// so these tests need no ImageMagick, SoX, Assimp or opusenc on the machine.
/// </summary>
public sealed class ExternalToolConverterTests
{
    private readonly ExternalToolConverter _converter = new(
        new ConfigurationBuilder().Build(),
        NullLogger<ExternalToolConverter>.Instance);

    [Fact]
    public async Task Unknown_kind_is_rejected_with_404()
    {
        var ex = await ConvertFails("sculpture", ".png", "png");

        Assert.Equal(404, ex.StatusCode);
        Assert.Contains("sculpture", ex.Message);
    }

    [Fact]
    public async Task Unknown_output_format_is_rejected_with_400()
    {
        var ex = await ConvertFails("image", ".png", "tiff");

        Assert.Equal(400, ex.StatusCode);
        Assert.Contains("Unsupported format 'tiff'", ex.Message);
    }

    [Fact]
    public async Task Unknown_input_extension_is_rejected_with_400()
    {
        var ex = await ConvertFails("image", ".svg", "png");

        Assert.Equal(400, ex.StatusCode);
        Assert.Contains("Unsupported input '.svg'", ex.Message);
    }

    [Fact]
    public async Task Opus_from_mp3_is_rejected_with_400()
    {
        var ex = await ConvertFails("audio", ".mp3", "opus");

        Assert.Equal(400, ex.StatusCode);
        Assert.Contains("needs one of these inputs", ex.Message);
    }

    [Fact]
    public void Kinds_lists_model_image_and_audio()
    {
        Assert.Equal(["model", "image", "audio"], _converter.Kinds);
    }

    private async Task<ConversionException> ConvertFails(string kind, string inputExtension, string to)
    {
        using var input = new MemoryStream([1, 2, 3]);
        return await Assert.ThrowsAsync<ConversionException>(() =>
            _converter.ConvertAsync(kind, input, inputExtension, to, CancellationToken.None));
    }
}
