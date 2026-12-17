using System.Net.Mail;

namespace Dsam.Api.Services;

/// <summary>
/// Someone who can own assets: an account, created the first time its email address is verified,
/// or a guest, who has no email and is known only by a random id.
/// </summary>
public sealed record User(Guid Id, string? Email);

public sealed class UserStore(Database database)
{
    /// <summary>The address in the one form we store and compare, or null if it is not an email address.</summary>
    public static string? NormalizeEmail(string? input)
    {
        var email = input?.Trim().ToLowerInvariant();
        return email is { Length: > 0 and <= 254 }
            && MailAddress.TryCreate(email, out var parsed)
            && parsed.Address == email // rejects "Name <a@b.c>"
            ? email
            : null;
    }

    public User CreateGuest()
    {
        var guest = new User(Guid.NewGuid(), Email: null);
        using var connection = database.Open();
        // The email column is required and unique. This placeholder is not a valid address, so nobody can sign in as it.
        connection.Command(
            "INSERT INTO users (id, email, created_utc) VALUES ($id, $email, $now)",
            ("$id", guest.Id), ("$email", $"guest:{guest.Id}"), ("$now", DateTime.UtcNow)).ExecuteNonQuery();
        return guest;
    }

    public User GetOrCreate(string email)
    {
        using var connection = database.Open();
        connection.Command(
            "INSERT INTO users (id, email, created_utc) VALUES ($id, $email, $now) ON CONFLICT (email) DO NOTHING",
            ("$id", Guid.NewGuid()), ("$email", email), ("$now", DateTime.UtcNow)).ExecuteNonQuery();

        var id = (string)connection.Command("SELECT id FROM users WHERE email = $email", ("$email", email)).ExecuteScalar()!;
        return new User(Guid.Parse(id), email);
    }
}
