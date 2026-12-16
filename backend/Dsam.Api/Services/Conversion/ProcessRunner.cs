using System.Diagnostics;

namespace Dsam.Api.Services;

/// <summary>Runs one external program with a timeout.</summary>
internal static class ProcessRunner
{
    /// <summary>
    /// Runs the program and waits for it. Nothing user-supplied reaches a shell: the arguments are passed as-is.
    /// On timeout the whole process tree is killed, so no helper program is left running.
    /// </summary>
    public static async Task<ProcessResult> RunAsync(string exe, string[] args, TimeSpan timeout, string? workDir, CancellationToken ct)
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
            return new ProcessResult(process.ExitCode, await stdout, await stderr);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            // Only the timeout fired (the caller did not cancel), so report it as a gateway timeout.
            process.Kill(entireProcessTree: true);
            throw new ConversionException("Conversion timed out.", StatusCodes.Status504GatewayTimeout);
        }
    }
}
