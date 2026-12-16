namespace Dsam.Api.Services;

/// <summary>Converts uploaded files using the command-line tools described by <see cref="ConverterSpecs"/>.</summary>
public interface IFileConverter
{
    IReadOnlyCollection<string> Kinds { get; }
    bool TryGetSpec(string kind, out ConverterSpec spec);
    Task<ConverterStatus> StatusAsync(string kind, CancellationToken ct);
    Task<ConversionResult> ConvertAsync(string kind, Stream input, string inputExtension, string to, CancellationToken ct);
}
