using MailKit;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;

namespace Dsam.Api.Services;

public interface IEmailSender
{
    /// <summary>Delivers a sign-in code to the address. Throws if it could not be sent.</summary>
    Task SendLoginCodeAsync(string email, string code, CancellationToken ct);
}

/// <summary>
/// Sends through the SMTP server named by SMTP_HOST. Without one, Development writes the code to the console
/// instead, and any other environment refuses.
/// </summary>
public sealed class SmtpEmailSender(IConfiguration config, IWebHostEnvironment env, ILogger<SmtpEmailSender> logger) : IEmailSender
{
    public async Task SendLoginCodeAsync(string email, string code, CancellationToken ct)
    {
        var host = config["SMTP_HOST"];
        if (host is null)
        {
            if (!env.IsDevelopment())
                throw new InvalidOperationException("SMTP_HOST is not set, so sign-in codes cannot be emailed. See .env.example.");
            logger.LogWarning("SMTP_HOST is not set. Sign-in code for {Email}: {Code}", email, code);
            return;
        }

        var message = new MimeMessage();
        message.From.Add(MailboxAddress.Parse(
            config["SMTP_FROM"] ?? config["SMTP_USER"] ?? throw new InvalidOperationException("SMTP_FROM is not set.")));
        message.To.Add(MailboxAddress.Parse(email));
        message.Subject = $"{code} is your DSAM sign-in code";
        message.Body = new TextPart("plain")
        {
            Text = $"""
                Your DSAM sign-in code is {code}

                It works once and expires in {LoginCodes.Lifetime.TotalMinutes:0} minutes.
                If you did not ask for it, you can ignore this email.
                """,
        };

        using var client = new SmtpClient { Timeout = 15_000 };
        var port = config.GetValue("SMTP_PORT", 587);
        var user = config["SMTP_USER"];
        // Port 465 is TLS from the first byte. Elsewhere STARTTLS is required whenever there is a password to protect.
        var security = port == 465 ? SecureSocketOptions.SslOnConnect
            : user is not null ? SecureSocketOptions.StartTls
            : SecureSocketOptions.StartTlsWhenAvailable;
        await client.ConnectAsync(host, port, security, ct);
        if (user is not null)
            await client.AuthenticateAsync(user, config["SMTP_PASSWORD"] ?? "", ct);
        await client.SendAsync(new SendRequest(message), ct);
        await client.DisconnectAsync(quit: true, ct);
    }
}
