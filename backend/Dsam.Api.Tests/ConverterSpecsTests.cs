using Dsam.Api.Services;
using Xunit;

namespace Dsam.Api.Tests;

/// <summary>Checks the command lines each converter builds. Nothing is run.</summary>
public sealed class ConverterSpecsTests
{
    private const string InputPng = "/in/input.png";
    private const string OutputJpg = "/out/output.jpg";

    // ----- Images (ImageMagick) -----

    [Fact]
    public void Image_jpg_starts_with_the_resource_limits()
    {
        var args = BuildImage(InputPng, "png", OutputJpg, "jpg");

        Assert.Equal(
            ["-limit", "memory", "256MiB", "-limit", "map", "512MiB",
             "-limit", "width", "16000", "-limit", "height", "16000", "-limit", "time", "25"],
            args.Take(15));
    }

    [Fact]
    public void Image_reads_the_first_frame_only_with_an_explicit_input_format()
    {
        var args = BuildImage(InputPng, "png", OutputJpg, "jpg");

        Assert.Contains("png:/in/input.png[0]", args);
    }

    [Fact]
    public void Image_jpg_writes_with_the_jpeg_format_prefix()
    {
        var args = BuildImage(InputPng, "png", OutputJpg, "jpg");

        Assert.Equal("jpeg:/out/output.jpg", args[^1]);
    }

    [Fact]
    public void Image_jpg_puts_its_extra_arguments_between_input_and_output()
    {
        var args = BuildImage(InputPng, "png", OutputJpg, "jpg");

        Assert.Equal(
            ["png:/in/input.png[0]", "-background", "white", "-alpha", "remove", "-alpha", "off", "-quality", "90", "jpeg:/out/output.jpg"],
            args.Skip(15));
    }

    [Fact]
    public void Image_png_output_has_no_extra_arguments()
    {
        var args = BuildImage(InputPng, "png", "/out/output.png", "png");

        Assert.Equal(["png:/in/input.png[0]", "png:/out/output.png"], args.Skip(15));
    }

    [Fact]
    public void Image_jpg_output_is_registered_with_a_white_background()
    {
        var format = ConverterSpecs.Image.Outputs["jpg"];

        Assert.Equal("jpeg", format.ToolId);
        Assert.Equal("image/jpeg", format.ContentType);
        Assert.Contains("-background", format.ExtraArgs);
        Assert.Contains("white", format.ExtraArgs);
    }

    [Fact]
    public void Image_uses_magick_with_convert_as_fallback()
    {
        var tool = ConverterSpecs.Image.Tool;

        Assert.Equal("magick", tool.DefaultExe);
        Assert.Equal(["convert"], tool.Fallbacks ?? []);
    }

    // ----- 3D models (Assimp) -----

    [Fact]
    public void Model_export_puts_the_format_flag_last()
    {
        var format = ConverterSpecs.Model.Outputs["fbx"];

        var args = ConverterSpecs.Model.BuildArgs("/in/input.glb", "glb", "/out/output.fbx", format);

        Assert.Equal(["export", "/in/input.glb", "/out/output.fbx", "-ffbx"], args);
    }

    [Fact]
    public void Model_dae_uses_the_collada_tool_id()
    {
        var format = ConverterSpecs.Model.Outputs["dae"];

        var args = ConverterSpecs.Model.BuildArgs("/in/input.glb", "glb", "/out/output.dae", format);

        Assert.Equal("collada", format.ToolId);
        Assert.Equal(["export", "/in/input.glb", "/out/output.dae", "-fcollada"], args);
    }

    [Fact]
    public void Model_uses_assimp()
    {
        Assert.Equal("assimp", ConverterSpecs.Model.Tool.DefaultExe);
    }

    // ----- Audio (SoX, and opusenc for Opus) -----

    [Fact]
    public void Audio_ogg_passes_its_extra_arguments_before_the_output()
    {
        var format = ConverterSpecs.Audio.Outputs["ogg"];

        var args = ConverterSpecs.Audio.BuildArgs("/in/input.wav", "wav", "/out/output.ogg", format);

        Assert.Equal(["-V1", "-t", "wav", "/in/input.wav", "-t", "ogg", "-C", "5", "/out/output.ogg"], args);
    }

    [Fact]
    public void Audio_opus_is_written_by_opusenc_not_sox()
    {
        var format = ConverterSpecs.Audio.Outputs["opus"];

        Assert.Equal("opusenc", format.Tool!.DefaultExe);
        Assert.Equal("Converters:OpusencPath", format.Tool.ExeConfigKey);
    }

    [Fact]
    public void Audio_opus_only_accepts_wav_and_flac_input()
    {
        var format = ConverterSpecs.Audio.Outputs["opus"];

        Assert.Equal([".wav", ".flac"], format.OnlyInputs ?? []);
    }

    [Fact]
    public void Audio_opus_builds_quiet_input_output_arguments()
    {
        var format = ConverterSpecs.Audio.Outputs["opus"];

        var args = format.BuildArgs!("/in/input.wav", "/out/output.opus");

        Assert.Equal(["--quiet", "/in/input.wav", "/out/output.opus"], args);
    }

    [Fact]
    public void Audio_uses_sox()
    {
        Assert.Equal("sox", ConverterSpecs.Audio.Tool.DefaultExe);
    }

    private static string[] BuildImage(string input, string inputTag, string output, string formatId) =>
        ConverterSpecs.Image.BuildArgs(input, inputTag, output, ConverterSpecs.Image.Outputs[formatId]);
}
