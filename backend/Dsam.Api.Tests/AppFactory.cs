using Dsam.Api.Services;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace Dsam.Api.Tests;

/// <summary>The whole web app in memory: data in a temporary folder, emails captured instead of sent.</summary>
internal sealed class AppFactory(string dataPath) : WebApplicationFactory<Program>
{
    public const string Secret = "a-test-secret-that-is-at-least-32-characters";
    public const string LegacyOwner = "first@example.com";

    public FakeEmailSender Emails { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.UseSetting("Storage:DataPath", dataPath);
        builder.UseSetting("JWT_SECRET", Secret);
        builder.UseSetting("LEGACY_ASSETS_OWNER", LegacyOwner);
        builder.ConfigureTestServices(services => services.AddSingleton<IEmailSender>(Emails));
    }

    /// <summary>A client that already holds a valid session cookie for this address.</summary>
    public HttpClient CreateSignedInClient(string email)
    {
        var user = Services.GetRequiredService<UserStore>().GetOrCreate(email);
        return CreateClientWithToken(Services.GetRequiredService<SessionTokens>().Create(user));
    }

    public HttpClient CreateClientWithToken(string token)
    {
        var client = CreateDefaultClient();
        client.DefaultRequestHeaders.Add("Cookie", $"{SessionTokens.CookieName}={token}");
        return client;
    }
}

internal sealed class FakeEmailSender : IEmailSender
{
    public List<(string Email, string Code)> Sent { get; } = [];

    public Task SendLoginCodeAsync(string email, string code, CancellationToken ct)
    {
        Sent.Add((email, code));
        return Task.CompletedTask;
    }
}
