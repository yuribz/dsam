namespace Dsam.Api.Services;

/// <summary>What a finished external program reported: its exit code and everything it printed.</summary>
internal sealed record ProcessResult(int ExitCode, string Stdout, string Stderr);
