using System.Security.Cryptography;
using System.Text;

namespace Dsam.Api.Services;

/// <summary>
/// The one-time codes that are emailed to sign in. A code is six digits, works once, lasts ten minutes and allows
/// five guesses. Only the newest code for an address works, and an address gets at most five codes an hour, which
/// is what keeps six digits from being guessable.
/// </summary>
public sealed class LoginCodes(Database database, AuthSettings settings, TimeProvider clock)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(10);
    public static readonly TimeSpan ResendDelay = TimeSpan.FromSeconds(30);
    public const int MaxAttempts = 5;
    public const int MaxCodesPerHour = 5;

    /// <summary>Makes and records a new code for this address, or returns null if it has asked too often.</summary>
    public string? TryCreate(string email)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        using var connection = database.Open();
        using var transaction = connection.BeginTransaction();

        connection.Command("DELETE FROM login_codes WHERE created_utc < $cutoff", ("$cutoff", now.AddHours(-1))).ExecuteNonQuery();

        using (var reader = connection.Command(
            "SELECT COUNT(*), MAX(created_utc) > $recent FROM login_codes WHERE email = $email",
            ("$email", email), ("$recent", now - ResendDelay)).ExecuteReader())
        {
            reader.Read();
            var count = reader.GetInt32(0);
            if (count >= MaxCodesPerHour || (count > 0 && reader.GetBoolean(1))) return null;
        }

        var code = RandomNumberGenerator.GetInt32(1_000_000).ToString("D6");
        connection.Command(
            "INSERT INTO login_codes (email, code_hash, created_utc, expires_utc) VALUES ($email, $hash, $now, $expires)",
            ("$email", email), ("$hash", Hash(email, code)), ("$now", now), ("$expires", now + Lifetime)).ExecuteNonQuery();

        transaction.Commit();
        return code;
    }

    /// <summary>True if this is the live code for the address. Uses up the code, or one of its guesses.</summary>
    public bool TryRedeem(string email, string code)
    {
        using var connection = database.Open();
        // An immediate transaction: parallel guesses queue up here, so they cannot share one attempt count.
        using var transaction = connection.BeginTransaction();

        long id;
        string expected;
        using (var reader = connection.Command(
            """
            SELECT id, code_hash, expires_utc > $now AND attempts < $max AND used = 0
            FROM login_codes WHERE email = $email ORDER BY id DESC LIMIT 1
            """,
            ("$email", email), ("$now", clock.GetUtcNow().UtcDateTime), ("$max", MaxAttempts)).ExecuteReader())
        {
            if (!reader.Read() || !reader.GetBoolean(2)) return false;
            (id, expected) = (reader.GetInt64(0), reader.GetString(1));
        }

        var correct = CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(expected), Encoding.ASCII.GetBytes(Hash(email, code)));

        connection.Command(
            "UPDATE login_codes SET attempts = attempts + 1, used = $used WHERE id = $id",
            ("$used", correct ? 1 : 0), ("$id", id)).ExecuteNonQuery();

        transaction.Commit();
        return correct;
    }

    // Keyed with the server secret: a million possible codes would be trivial to recover from a plain hash.
    private string Hash(string email, string code) =>
        Convert.ToHexString(HMACSHA256.HashData(settings.Key, Encoding.UTF8.GetBytes($"login-code:{email}:{code}")));
}
