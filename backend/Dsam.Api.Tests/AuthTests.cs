using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Dsam.Api.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Xunit;

namespace Dsam.Api.Tests;

/// <summary>Signing in, staying signed in, and being kept out.</summary>
public sealed class AuthTests : IDisposable
{
    private const string Email = "ada@example.com";

    private readonly string _root = Path.Combine(Path.GetTempPath(), "dsam-auth-tests-" + Guid.NewGuid());
    private readonly AppFactory _factory;
    private readonly HttpClient _client;

    public AuthTests()
    {
        _factory = new AppFactory(_root);
        _client = _factory.CreateClient(); // keeps cookies, like a browser
    }

    public void Dispose()
    {
        _client.Dispose();
        _factory.Dispose();
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }

    [Theory]
    [InlineData("GET", "/api/assets")]
    [InlineData("GET", "/api/assets/11111111-1111-1111-1111-111111111111")]
    [InlineData("GET", "/api/assets/11111111-1111-1111-1111-111111111111/file")]
    [InlineData("DELETE", "/api/assets/11111111-1111-1111-1111-111111111111")]
    [InlineData("GET", "/api/auth/me")]
    public async Task Without_a_session_the_api_answers_401(string method, string path)
    {
        var response = await _client.SendAsync(new HttpRequestMessage(new HttpMethod(method), path));

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task A_guest_token_is_a_session_cookie_with_a_uuid_and_no_email()
    {
        using var browser = _factory.CreateDefaultClient();

        var response = await browser.PostAsync("/api/auth/guest", null);

        var cookie = Assert.Single(response.Headers.GetValues("Set-Cookie"));
        Assert.DoesNotContain("max-age", cookie.ToLowerInvariant());
        Assert.DoesNotContain("expires", cookie.ToLowerInvariant());
        Assert.Contains("httponly", cookie.ToLowerInvariant());
        var token = new JsonWebToken(cookie.Split(';')[0].Split('=', 2)[1]);
        Assert.True(Guid.TryParse(token.Subject, out _));
        Assert.False(token.TryGetClaim("email", out _));
    }

    [Fact]
    public async Task A_guest_can_save_and_list_assets()
    {
        await _client.PostAsync("/api/auth/guest", null);

        var created = await _client.PostAsync("/api/assets", Form(withKind: true));

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        Assert.Equal(1, (await _client.GetFromJsonAsync<JsonElement>("/api/assets")).GetArrayLength());
    }

    [Fact]
    public async Task Two_guests_do_not_see_each_others_assets()
    {
        using var other = _factory.CreateClient();
        await _client.PostAsync("/api/auth/guest", null);
        await other.PostAsync("/api/auth/guest", null);

        await _client.PostAsync("/api/assets", Form(withKind: true));

        Assert.Equal(0, (await other.GetFromJsonAsync<JsonElement>("/api/assets")).GetArrayLength());
    }

    [Fact]
    public async Task Signing_in_moves_the_guests_assets_into_the_account()
    {
        await _client.PostAsync("/api/auth/guest", null);
        await _client.PostAsync("/api/assets", Form(withKind: true));

        await VerifyAsync(await RequestCodeAsync());

        using var sameAccountElsewhere = _factory.CreateSignedInClient(Email);
        Assert.Equal(1, (await sameAccountElsewhere.GetFromJsonAsync<JsonElement>("/api/assets")).GetArrayLength());
    }

    [Fact]
    public async Task Asking_for_a_guest_session_does_not_replace_an_existing_one()
    {
        using var client = _factory.CreateSignedInClient(Email);

        var response = await client.PostAsync("/api/auth/guest", null);

        Assert.False(response.Headers.Contains("Set-Cookie"));
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(Email, body.GetProperty("email").GetString());
    }

    [Fact]
    public async Task A_guest_is_limited_to_10_MB()
    {
        await _client.PostAsync("/api/auth/guest", null);

        var response = await _client.PostAsync("/api/assets", Form(withKind: true, bytes: 10 * 1024 * 1024 + 1));

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("10 MB", body.GetProperty("error").GetString());
    }

    [Fact]
    public async Task An_account_can_save_more_than_a_guest()
    {
        using var client = _factory.CreateSignedInClient(Email);

        var response = await client.PostAsync("/api/assets", Form(withKind: true, bytes: 10 * 1024 * 1024 + 1));

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var usage = await client.GetFromJsonAsync<JsonElement>("/api/assets/usage");
        Assert.Equal(10 * 1024 * 1024 + 1, usage.GetProperty("used").GetInt64());
        Assert.Equal(50 * 1024 * 1024, usage.GetProperty("limit").GetInt64());
    }

    [Fact]
    public async Task A_guest_can_use_the_converters()
    {
        var response = await _client.GetAsync("/api/convert/capabilities");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task The_emailed_code_signs_you_in()
    {
        var code = await RequestCodeAsync();

        Assert.Equal(HttpStatusCode.OK, (await VerifyAsync(code)).StatusCode);

        var me = await _client.GetFromJsonAsync<JsonElement>("/api/auth/me");
        Assert.Equal(Email, me.GetProperty("email").GetString());
    }

    [Fact]
    public async Task The_cookie_is_http_only_same_site_strict_and_lasts_30_days()
    {
        var response = await VerifyAsync(await RequestCodeAsync());

        var cookie = Assert.Single(response.Headers.GetValues("Set-Cookie")).ToLowerInvariant();
        Assert.Contains("httponly", cookie);
        Assert.Contains("samesite=strict", cookie);
        Assert.Contains("max-age=2592000", cookie);
    }

    [Fact]
    public void The_token_carries_the_user_and_an_expiry_30_days_out()
    {
        var user = new User(Guid.NewGuid(), Email);

        var token = new JsonWebToken(_factory.Services.GetRequiredService<SessionTokens>().Create(user));

        Assert.Equal(user.Id.ToString(), token.Subject);
        Assert.Equal(Email, token.GetClaim("email").Value);
        Assert.InRange(token.ValidTo - DateTime.UtcNow, TimeSpan.FromDays(29.99), TimeSpan.FromDays(30));
    }

    [Fact]
    public async Task An_expired_token_is_refused()
    {
        var past = new FixedClock(DateTimeOffset.UtcNow.AddDays(-31));
        var token = new SessionTokens(_factory.Services.GetRequiredService<AuthSettings>(), past)
            .Create(new User(Guid.NewGuid(), Email));

        using var client = _factory.CreateClientWithToken(token);

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/me")).StatusCode);
    }

    [Fact]
    public async Task A_token_signed_with_another_secret_is_refused()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["JWT_SECRET"] = new string('x', 48) })
            .Build();
        var token = new SessionTokens(new AuthSettings(config), TimeProvider.System).Create(new User(Guid.NewGuid(), Email));

        using var client = _factory.CreateClientWithToken(token);

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/me")).StatusCode);
    }

    [Fact]
    public async Task An_unsigned_token_is_refused()
    {
        var token = new JsonWebTokenHandler().CreateToken(
            $$"""{"iss":"dsam","aud":"dsam","sub":"{{Guid.NewGuid()}}","email":"{{Email}}","exp":4102444800}""");

        using var client = _factory.CreateClientWithToken(token);

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/me")).StatusCode);
    }

    [Fact]
    public async Task A_wrong_code_is_refused()
    {
        var code = await RequestCodeAsync();

        Assert.Equal(HttpStatusCode.BadRequest, (await VerifyAsync(WrongVersionOf(code))).StatusCode);
    }

    [Fact]
    public async Task A_code_works_only_once()
    {
        var code = await RequestCodeAsync();
        await VerifyAsync(code);

        Assert.Equal(HttpStatusCode.BadRequest, (await VerifyAsync(code)).StatusCode);
    }

    [Fact]
    public async Task After_five_wrong_guesses_even_the_right_code_is_refused()
    {
        var code = await RequestCodeAsync();
        for (var i = 0; i < 5; i++)
            await VerifyAsync(WrongVersionOf(code));

        Assert.Equal(HttpStatusCode.BadRequest, (await VerifyAsync(code)).StatusCode);
    }

    [Fact]
    public async Task Asking_again_straight_away_is_rate_limited()
    {
        await RequestCodeAsync();

        var again = await _client.PostAsJsonAsync("/api/auth/request-code", new { email = Email });

        Assert.Equal(HttpStatusCode.TooManyRequests, again.StatusCode);
        Assert.Single(_factory.Emails.Sent);
    }

    [Theory]
    [InlineData("")]
    [InlineData("not an email")]
    [InlineData("Ada <ada@example.com>")]
    public async Task An_invalid_address_is_refused(string email)
    {
        var response = await _client.PostAsJsonAsync("/api/auth/request-code", new { email });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Signing_out_ends_the_session()
    {
        await VerifyAsync(await RequestCodeAsync());

        await _client.PostAsync("/api/auth/logout", null);

        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.GetAsync("/api/auth/me")).StatusCode);
    }

    [Fact]
    public async Task Users_cannot_reach_each_others_assets_over_http()
    {
        using var ada = _factory.CreateSignedInClient(Email);
        using var bob = _factory.CreateSignedInClient("bob@example.com");

        var created = await ada.PostAsync("/api/assets", Form(withKind: true));
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();

        Assert.Equal(0, (await bob.GetFromJsonAsync<JsonElement>("/api/assets")).GetArrayLength());
        Assert.Equal(HttpStatusCode.NotFound, (await bob.GetAsync($"/api/assets/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await bob.GetAsync($"/api/assets/{id}/file")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await bob.PutAsync($"/api/assets/{id}", Form(withKind: false))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await bob.DeleteAsync($"/api/assets/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await ada.GetAsync($"/api/assets/{id}/file")).StatusCode);
    }

    [Theory]
    [InlineData(AppFactory.LegacyOwner, 1)]
    [InlineData(Email, 0)]
    public async Task Only_the_configured_owner_receives_assets_from_before_accounts(string email, int expected)
    {
        Directory.CreateDirectory(_root);
        File.WriteAllText(Path.Combine(_root, "index.json"), $$"""
            [{ "id": "{{Guid.NewGuid()}}", "name": "Old", "kind": "raster", "extension": ".png", "size": 5,
               "createdUtc": "2026-01-02T03:04:05Z", "updatedUtc": "2026-01-02T03:04:05Z" }]
            """);

        await _client.PostAsJsonAsync("/api/auth/request-code", new { email });
        var code = _factory.Emails.Sent.Last().Code;
        var verified = await _client.PostAsJsonAsync("/api/auth/verify", new { email, code });
        Assert.Equal(HttpStatusCode.OK, verified.StatusCode);

        Assert.Equal(expected, (await _client.GetFromJsonAsync<JsonElement>("/api/assets")).GetArrayLength());
    }

    [Fact]
    public void DotEnv_skips_comments_and_strips_quotes()
    {
        var values = DotEnv.Parse(["# comment", "", "A=1", "B = \"two words\"", "C='x=y'", "EMPTY="]);

        Assert.Equal(3, values.Count);
        Assert.Equal("1", values["A"]);
        Assert.Equal("two words", values["B"]);
        Assert.Equal("x=y", values["C"]);
    }

    // ----- helpers -----

    private async Task<string> RequestCodeAsync()
    {
        var response = await _client.PostAsJsonAsync("/api/auth/request-code", new { email = Email });
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        return _factory.Emails.Sent.Last().Code;
    }

    private Task<HttpResponseMessage> VerifyAsync(string code) =>
        _client.PostAsJsonAsync("/api/auth/verify", new { email = Email, code });

    private static string WrongVersionOf(string code) => code == "000000" ? "111111" : "000000";

    private static MultipartFormDataContent Form(bool withKind, int bytes = 3)
    {
        var form = new MultipartFormDataContent { { new StringContent("Logo"), "name" } };
        if (withKind) form.Add(new StringContent("raster"), "kind");
        var file = new ByteArrayContent(new byte[bytes]);
        file.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        form.Add(file, "file", "a.png");
        return form;
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
