using System.Diagnostics;

namespace Dsam.Api.Services;

public sealed class ConversionException(string message, int statusCode = StatusCodes.Status500InternalServerError)
    : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}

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

public sealed record ConverterStatus(bool Available, IReadOnlyCollection<string> Formats, IReadOnlyCollection<string> Inputs);

public sealed record ConversionResult(byte[] Bytes, string ContentType, string Extension);

public interface IFileConverter
{
    IReadOnlyCollection<string> Kinds { get; }
    bool TryGetSpec(string kind, out ConverterSpec spec);
    Task<ConverterStatus> StatusAsync(string kind, CancellationToken ct);
    Task<ConversionResult> ConvertAsync(string kind, Stream input, string inputExtension, string to, CancellationToken ct);
}

public static class ConverterSpecs
{
    private static OutputFormat F(string id, string toolId, string mime, params string[] extra) => new(id, toolId, mime, extra);

    private static Dictionary<string, T> Map<T>(params (string Key, T Value)[] items) =>
        items.ToDictionary(i => i.Key, i => i.Value, StringComparer.OrdinalIgnoreCase);

    /// <summary>3D models via the Assimp CLI. In Docker: apt-get install assimp-utils.</summary>
    public static readonly ConverterSpec Model = new(
        "model", new("Converters:AssimpPath", "assimp", ["version"]), TimeSpan.FromSeconds(30),
        Inputs: Map((".glb", "glb")),
        Outputs: Map(
            ("fbx", F("fbx", "fbx", "application/octet-stream")),
            ("obj", F("obj", "obj", "text/plain")),
            ("stl", F("stl", "stl", "model/stl")),
            ("ply", F("ply", "ply", "application/octet-stream")),
            ("dae", F("dae", "collada", "model/vnd.collada+xml"))),
        BuildArgs: (input, _, output, fmt) => ["export", input, output, "-f" + fmt.ToolId]);

    /// <summary>
    /// Raster images via ImageMagick 7 (`magick`). Input and output both carry an explicit format prefix
    /// ("png:file"), which stops ImageMagick guessing the type from content. That guessing is how crafted
    /// files reach its more dangerous coders. Resource limits cap memory and size.
    /// In Docker: apt-get install imagemagick.
    /// </summary>
    public static readonly ConverterSpec Image = new(
        "image", new("Converters:MagickPath", "magick", ["-version"], Fallbacks: ["convert"]), TimeSpan.FromSeconds(30),
        Inputs: Map((".png", "png"), (".jpg", "jpeg"), (".jpeg", "jpeg"), (".bmp", "bmp"), (".gif", "gif"), (".webp", "webp")),
        Outputs: Map(
            ("png", F("png", "png", "image/png")),
            ("jpg", F("jpg", "jpeg", "image/jpeg", "-background", "white", "-alpha", "remove", "-alpha", "off", "-quality", "90")),
            ("bmp", F("bmp", "bmp", "image/bmp", "-background", "white", "-alpha", "remove", "-alpha", "off")),
            ("gif", F("gif", "gif", "image/gif")),
            ("webp", F("webp", "webp", "image/webp", "-quality", "90"))),
        BuildArgs: (input, inTag, output, fmt) =>
        [
            "-limit", "memory", "256MiB", "-limit", "map", "512MiB",
            "-limit", "width", "16000", "-limit", "height", "16000", "-limit", "time", "25",
            $"{inTag}:{input}[0]", // [0] = first frame only (animated GIF/WebP -> still)
            .. fmt.ExtraArgs,
            $"{fmt.ToolId}:{output}",
        ]);

    /// <summary>
    /// Audio via SoX. Ogg Vorbis, Opus, FLAC and MP3 (patents expired in 2017; LAME is open source) plus WAV.
    /// SoX can read Opus but not write it, so Opus output uses `opusenc` (package opus-tools) and only
    /// accepts WAV or FLAC input.
    /// In Docker: apt-get install sox libsox-fmt-all opus-tools.
    /// </summary>
    public static readonly ConverterSpec Audio = new(
        "audio", new("Converters:SoxPath", "sox", ["--version"]), TimeSpan.FromSeconds(120),
        Inputs: Map((".wav", "wav"), (".flac", "flac"), (".ogg", "ogg"), (".mp3", "mp3")), // Opus is output-only: Ubuntu/Debian SoX cannot read it
        Outputs: Map(
            ("wav", F("wav", "wav", "audio/wav")),
            ("ogg", F("ogg", "ogg", "audio/ogg", "-C", "5")),
            ("opus", new OutputFormat("opus", "opus", "audio/ogg", [],
                Tool: new("Converters:OpusencPath", "opusenc", ["--version"]),
                BuildArgs: (input, output) => ["--quiet", input, output],
                OnlyInputs: [".wav", ".flac"])),
            ("flac", F("flac", "flac", "audio/flac")),
            ("mp3", F("mp3", "mp3", "audio/mpeg", "-C", "192"))),
        BuildArgs: (input, inTag, output, fmt) =>
            ["-V1", "-t", inTag, input, "-t", fmt.ToolId, .. fmt.ExtraArgs, output]);

    public static readonly ConverterSpec[] All = [Model, Image, Audio];
}

/// <summary>
/// Runs the command-line tool described by a <see cref="ConverterSpec"/>. No shell is involved, nothing
/// user-supplied reaches the command line (fixed file names, formats checked against an allow-list), every
/// run has a timeout, and at most two run at once.
/// </summary>
public sealed class ExternalToolConverter(IConfiguration config, ILogger<ExternalToolConverter> log) : IFileConverter
{
    private readonly Dictionary<string, ConverterSpec> _specs = ConverterSpecs.All.ToDictionary(s => s.Kind, StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, bool> _available = new();   // keyed by tool config key
    private readonly SemaphoreSlim _slots = new(2, 2);

    public IReadOnlyCollection<string> Kinds => _specs.Keys;

    public bool TryGetSpec(string kind, out ConverterSpec spec) => _specs.TryGetValue(kind, out spec!);

    private readonly Dictionary<string, string> _resolved = new(); // tool config key -> executable that worked

    /// <summary>Names to try, in order: the configured one alone, or the default then the fallbacks.</summary>
    private string[] Candidates(ExternalTool tool) =>
        config[tool.ExeConfigKey] is { Length: > 0 } configured ? [configured] : [tool.DefaultExe, .. tool.Fallbacks ?? []];

    private string ExeFor(ExternalTool tool)
    {
        lock (_available) return _resolved.TryGetValue(tool.ExeConfigKey, out var exe) ? exe : Candidates(tool)[0];
    }

    /// <summary>Only formats whose tool is installed are listed, so the UI can offer exactly what works.</summary>
    public async Task<ConverterStatus> StatusAsync(string kind, CancellationToken ct)
    {
        var spec = _specs[kind];
        var formats = new List<string>();
        foreach (var f in spec.Outputs.Values)
            if (await IsAvailableAsync(f.Tool ?? spec.Tool, ct)) formats.Add(f.Id);
        return new ConverterStatus(formats.Count > 0, formats, spec.Inputs.Keys.ToArray());
    }

    private async Task<bool> IsAvailableAsync(ExternalTool tool, CancellationToken ct)
    {
        lock (_available)
            if (_available.TryGetValue(tool.ExeConfigKey, out var known)) return known;

        var ok = false;
        foreach (var exe in Candidates(tool))
        {
            try
            {
                var (code, _, _) = await RunAsync(exe, tool.ProbeArgs, TimeSpan.FromSeconds(10), workDir: null, ct);
                if (code != 0) continue;
                lock (_available) _resolved[tool.ExeConfigKey] = exe;
                ok = true;
                break;
            }
            catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or FileNotFoundException)
            {
                // executable not found: try the next candidate
            }
        }
        lock (_available) _available[tool.ExeConfigKey] = ok;
        return ok;
    }

    public async Task<ConversionResult> ConvertAsync(string kind, Stream input, string inputExtension, string to, CancellationToken ct)
    {
        if (!_specs.TryGetValue(kind, out var spec))
            throw new ConversionException($"Unknown conversion kind '{kind}'.", StatusCodes.Status404NotFound);

        var wanted = to.Equals("jpeg", StringComparison.OrdinalIgnoreCase) ? "jpg" : to; // common alias
        if (!spec.Outputs.TryGetValue(wanted, out var format))
            throw new ConversionException($"Unsupported format '{to}'. Use one of: {string.Join(", ", spec.Outputs.Keys)}.", StatusCodes.Status400BadRequest);
        if (!spec.Inputs.TryGetValue(inputExtension, out var inTag))
            throw new ConversionException($"Unsupported input '{inputExtension}'. Use one of: {string.Join(", ", spec.Inputs.Keys)}.", StatusCodes.Status400BadRequest);
        if (format.OnlyInputs is { } only && !only.Contains(inputExtension, StringComparer.OrdinalIgnoreCase))
            throw new ConversionException($"{format.Id} output needs one of these inputs: {string.Join(", ", only)}.", StatusCodes.Status400BadRequest);

        var tool = format.Tool ?? spec.Tool;
        if (!await IsAvailableAsync(tool, ct))
            throw new ConversionException($"'{ExeFor(tool)}' is not installed on the server, so {format.Id} output is unavailable.", StatusCodes.Status503ServiceUnavailable);

        await _slots.WaitAsync(ct);
        var work = Directory.CreateTempSubdirectory("dsam-convert-");
        try
        {
            // Fixed names built only from allow-listed values.
            var inPath = Path.Combine(work.FullName, "input." + inTag);
            var outPath = Path.Combine(work.FullName, "output." + format.Id);

            await using (var fs = File.Create(inPath))
                await input.CopyToAsync(fs, ct);

            var args = format.BuildArgs?.Invoke(inPath, outPath) ?? spec.BuildArgs(inPath, inTag, outPath, format);
            var (code, _, stderr) = await RunAsync(ExeFor(tool), args, spec.Timeout, work.FullName, ct);
            if (code != 0 || !File.Exists(outPath))
            {
                log.LogWarning("{Kind}->{Format} conversion failed ({Code}): {Err}", spec.Kind, format.Id, code, stderr);
                throw new ConversionException($"The {spec.Kind} file could not be converted.", StatusCodes.Status422UnprocessableEntity);
            }
            return new ConversionResult(await File.ReadAllBytesAsync(outPath, ct), format.ContentType, format.Id);
        }
        finally
        {
            _slots.Release();
            try { work.Delete(recursive: true); } catch (IOException) { /* temp cleanup is best effort */ }
        }
    }

    private async Task<(int Code, string Stdout, string Stderr)> RunAsync(string exe, string[] args, TimeSpan timeout, string? workDir, CancellationToken ct)
    {
        var psi = new ProcessStartInfo(exe)
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            WorkingDirectory = workDir ?? Environment.CurrentDirectory,
        };
        foreach (var a in args) psi.ArgumentList.Add(a); // ArgumentList: no shell, no quoting problems

        using var process = Process.Start(psi) ?? throw new ConversionException($"Could not start '{psi.FileName}'.");
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(timeout);

        var stdout = process.StandardOutput.ReadToEndAsync(cts.Token);
        var stderr = process.StandardError.ReadToEndAsync(cts.Token);
        try
        {
            await process.WaitForExitAsync(cts.Token);
            return (process.ExitCode, await stdout, await stderr);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            process.Kill(entireProcessTree: true);
            throw new ConversionException("Conversion timed out.", StatusCodes.Status504GatewayTimeout);
        }
    }
}
