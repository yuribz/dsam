using System.Collections.Concurrent;
using System.ComponentModel;

namespace Dsam.Api.Services;

/// <summary>Finds the executable that works for each external tool, and remembers the answer.</summary>
/// <remarks>
/// Probing runs the program, so each tool is probed once and the result is kept for the life of the process.
/// Keys are the tool's config key, so two tools that share a name are still tracked separately.
/// </remarks>
internal sealed class ToolLocator(IConfiguration config)
{
    // Value: the executable that answered the probe, or null when no candidate is installed.
    private readonly ConcurrentDictionary<string, string?> _working = new(StringComparer.Ordinal);

    public async Task<bool> IsAvailableAsync(ExternalTool tool, CancellationToken ct)
    {
        if (_working.TryGetValue(tool.ExeConfigKey, out var known))
            return known is not null;

        var exe = await ProbeAsync(tool, ct);
        _working[tool.ExeConfigKey] = exe;
        return exe is not null;
    }

    /// <summary>The executable that worked, or the first candidate when nothing has been found yet.</summary>
    public string ExecutableFor(ExternalTool tool) =>
        _working.TryGetValue(tool.ExeConfigKey, out var exe) && exe is not null ? exe : Candidates(tool)[0];

    /// <summary>Names to try, in order: the configured one alone, or the default then the fallbacks.</summary>
    private string[] Candidates(ExternalTool tool) =>
        config[tool.ExeConfigKey] is { Length: > 0 } configured ? [configured] : [tool.DefaultExe, .. tool.Fallbacks ?? []];

    private async Task<string?> ProbeAsync(ExternalTool tool, CancellationToken ct)
    {
        foreach (var exe in Candidates(tool))
        {
            try
            {
                var result = await ProcessRunner.RunAsync(exe, tool.ProbeArgs, TimeSpan.FromSeconds(10), workDir: null, ct);
                if (result.ExitCode == 0) return exe;
            }
            catch (Exception ex) when (ex is Win32Exception or FileNotFoundException)
            {
                // Not installed under this name: try the next candidate.
            }
        }
        return null;
    }
}
