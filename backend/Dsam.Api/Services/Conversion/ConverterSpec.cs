namespace Dsam.Api.Services;

/// <summary>
/// A command-line program: how to find it (config key, default name, optional fallback names tried in order,
/// e.g. ImageMagick 7 is "magick" but ImageMagick 6 on Ubuntu is "convert") and how to ask it "are you installed?".
/// </summary>
public sealed record ExternalTool(string ExeConfigKey, string DefaultExe, string[] ProbeArgs, string[]? Fallbacks = null);

/// <summary>
/// One output format a converter can write. <c>ToolId</c> is what the spec's tool calls it. A format may
/// name its own <c>Tool</c> and <c>BuildArgs</c> (when the main tool cannot write it, e.g. SoX and Opus) and
/// may restrict which inputs it accepts.
/// </summary>
public sealed record OutputFormat(
    string Id, string ToolId, string ContentType, string[] ExtraArgs,
    ExternalTool? Tool = null,
    Func<string, string, string[]>? BuildArgs = null,   // (input path, output path)
    string[]? OnlyInputs = null);

/// <summary>
/// Describes one family of conversions (3D models, images, audio) done by one command-line tool.
/// Adding a format is one line in <see cref="ConverterSpecs"/>; no new class needed.
/// </summary>
public sealed record ConverterSpec(
    string Kind,
    ExternalTool Tool,
    TimeSpan Timeout,
    /// <summary>Accepted input extension -> the type tag we force on the tool (so it never guesses from content).</summary>
    IReadOnlyDictionary<string, string> Inputs,
    IReadOnlyDictionary<string, OutputFormat> Outputs,
    /// <summary>Builds the argument list from (input path, input type tag, output path, output format).</summary>
    Func<string, string, string, OutputFormat, string[]> BuildArgs);

/// <summary>Which formats and inputs a converter can offer right now (its tool is installed).</summary>
public sealed record ConverterStatus(bool Available, IReadOnlyCollection<string> Formats, IReadOnlyCollection<string> Inputs);

/// <summary>The converted bytes, with the content type and extension to serve them as.</summary>
public sealed record ConversionResult(byte[] Bytes, string ContentType, string Extension);
