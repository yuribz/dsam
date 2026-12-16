namespace Dsam.Api.Services;

/// <summary>
/// Runs the command-line tool described by a <see cref="ConverterSpec"/>. Nothing user-supplied reaches the
/// command line (fixed file names, formats checked against an allow-list), every run has a timeout, and at
/// most two run at once.
/// </summary>
public sealed class ExternalToolConverter(IConfiguration config, ILogger<ExternalToolConverter> log) : IFileConverter
{
    private readonly Dictionary<string, ConverterSpec> _specs =
        ConverterSpecs.All.ToDictionary(s => s.Kind, StringComparer.OrdinalIgnoreCase);
    private readonly ToolLocator _tools = new(config);

    // Two conversions at a time: each one can use a lot of memory and CPU.
    private readonly SemaphoreSlim _slots = new(2, 2);

    /// <summary>The validated request: which spec and format to use, and the input type tag to force.</summary>
    private sealed record ConversionPlan(ConverterSpec Spec, OutputFormat Format, string InputTag);

    public IReadOnlyCollection<string> Kinds => _specs.Keys;

    public bool TryGetSpec(string kind, out ConverterSpec spec) => _specs.TryGetValue(kind, out spec!);

    /// <summary>Only formats whose tool is installed are listed, so the UI can offer exactly what works.</summary>
    public async Task<ConverterStatus> StatusAsync(string kind, CancellationToken ct)
    {
        var spec = _specs[kind];
        var formats = new List<string>();
        foreach (var format in spec.Outputs.Values)
            if (await _tools.IsAvailableAsync(format.Tool ?? spec.Tool, ct)) formats.Add(format.Id);
        return new ConverterStatus(formats.Count > 0, formats, [.. spec.Inputs.Keys]);
    }

    public async Task<ConversionResult> ConvertAsync(string kind, Stream input, string inputExtension, string to, CancellationToken ct)
    {
        var plan = ResolveRequest(kind, inputExtension, to);

        var tool = plan.Format.Tool ?? plan.Spec.Tool;
        if (!await _tools.IsAvailableAsync(tool, ct))
            throw new ConversionException(
                $"'{_tools.ExecutableFor(tool)}' is not installed on the server, so {plan.Format.Id} output is unavailable.",
                StatusCodes.Status503ServiceUnavailable);

        await _slots.WaitAsync(ct);
        try
        {
            return await RunInTempFolderAsync(plan, tool, input, ct);
        }
        finally
        {
            _slots.Release();
        }
    }

    /// <summary>Checks the request against the spec. Every check runs before any external program does.</summary>
    private ConversionPlan ResolveRequest(string kind, string inputExtension, string to)
    {
        if (!_specs.TryGetValue(kind, out var spec))
            throw new ConversionException($"Unknown conversion kind '{kind}'.", StatusCodes.Status404NotFound);

        var wanted = to.Equals("jpeg", StringComparison.OrdinalIgnoreCase) ? "jpg" : to; // common alias
        if (!spec.Outputs.TryGetValue(wanted, out var format))
            throw new ConversionException($"Unsupported format '{to}'. Use one of: {string.Join(", ", spec.Outputs.Keys)}.", StatusCodes.Status400BadRequest);
        if (!spec.Inputs.TryGetValue(inputExtension, out var inputTag))
            throw new ConversionException($"Unsupported input '{inputExtension}'. Use one of: {string.Join(", ", spec.Inputs.Keys)}.", StatusCodes.Status400BadRequest);
        if (format.OnlyInputs is { } only && !only.Contains(inputExtension, StringComparer.OrdinalIgnoreCase))
            throw new ConversionException($"{format.Id} output needs one of these inputs: {string.Join(", ", only)}.", StatusCodes.Status400BadRequest);

        return new ConversionPlan(spec, format, inputTag);
    }

    /// <summary>
    /// Copies the input into a private temp folder, runs the tool there, and returns the output. The folder
    /// is deleted afterwards whether or not the conversion worked.
    /// </summary>
    private async Task<ConversionResult> RunInTempFolderAsync(ConversionPlan plan, ExternalTool tool, Stream input, CancellationToken ct)
    {
        var work = Directory.CreateTempSubdirectory("dsam-convert-");
        try
        {
            // Fixed names built only from allow-listed values.
            var inPath = Path.Combine(work.FullName, "input." + plan.InputTag);
            var outPath = Path.Combine(work.FullName, "output." + plan.Format.Id);

            await using (var file = File.Create(inPath))
                await input.CopyToAsync(file, ct);

            var args = BuildArgs(plan, inPath, outPath);
            var result = await ProcessRunner.RunAsync(_tools.ExecutableFor(tool), args, plan.Spec.Timeout, work.FullName, ct);
            if (result.ExitCode != 0 || !File.Exists(outPath))
            {
                log.LogWarning("{Kind}->{Format} conversion failed ({Code}): {Err}",
                    plan.Spec.Kind, plan.Format.Id, result.ExitCode, result.Stderr);
                throw new ConversionException($"The {plan.Spec.Kind} file could not be converted.", StatusCodes.Status422UnprocessableEntity);
            }

            return new ConversionResult(await File.ReadAllBytesAsync(outPath, ct), plan.Format.ContentType, plan.Format.Id);
        }
        finally
        {
            DeleteQuietly(work);
        }
    }

    private static string[] BuildArgs(ConversionPlan plan, string inPath, string outPath) =>
        plan.Format.BuildArgs?.Invoke(inPath, outPath)
        ?? plan.Spec.BuildArgs(inPath, plan.InputTag, outPath, plan.Format);

    private static void DeleteQuietly(DirectoryInfo folder)
    {
        try { folder.Delete(recursive: true); }
        catch (IOException) { /* temp cleanup is best effort */ }
    }
}
