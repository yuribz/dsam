namespace Dsam.Api.Models;

/// <summary>How much one user may keep in their library, counting every kind of asset together.</summary>
public static class StorageLimits
{
    private const long Megabyte = 1024 * 1024;

    public const long Guest = 10 * Megabyte;
    public const long Account = 50 * Megabyte;

    public static long For(bool isGuest) => isGuest ? Guest : Account;
}

/// <summary>A save was refused because it would take the user's library over their limit.</summary>
public sealed class StorageLimitException(long limit)
    : Exception($"Not enough space: your library is limited to {limit / 1024 / 1024} MB across all modes. Delete something and try again.");
