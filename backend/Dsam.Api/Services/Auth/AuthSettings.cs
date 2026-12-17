using System.Text;

namespace Dsam.Api.Services;

/// <summary>The sign-in settings, read from the environment or .env.</summary>
public sealed class AuthSettings
{
    public AuthSettings(IConfiguration config)
    {
        var secret = config["JWT_SECRET"] ?? "";
        Key = Encoding.UTF8.GetBytes(secret);
        if (Key.Length < 32)
            throw new InvalidOperationException(
                (secret.Length == 0 ? "JWT_SECRET is not set." : "JWT_SECRET is too short.")
                + " Put a random value of at least 32 characters in .env (see .env.example). `openssl rand -base64 48` makes one.");

        LegacyAssetsOwner = config["LEGACY_ASSETS_OWNER"] is { } email ? UserStore.NormalizeEmail(email) : null;
    }

    /// <summary>Signs session tokens and hashes login codes.</summary>
    public byte[] Key { get; }

    /// <summary>The user who receives the assets that were saved before there were accounts.</summary>
    public string? LegacyAssetsOwner { get; }
}
