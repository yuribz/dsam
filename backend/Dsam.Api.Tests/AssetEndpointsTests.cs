using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Dsam.Api.Tests;

/// <summary>Runs the whole web app in memory, with assets stored in a temporary folder.</summary>
public sealed class AssetEndpointsTests : IDisposable
{
    private static readonly byte[] PngBytes = [0x89, 0x50, 0x4E, 0x47, 1, 2, 3];

    private readonly string _root = Path.Combine(Path.GetTempPath(), "dsam-endpoint-tests-" + Guid.NewGuid());
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _client;

    public AssetEndpointsTests()
    {
        _factory = new AppFactory(_root);
        _client = _factory.CreateClient();
    }

    public void Dispose()
    {
        _client.Dispose();
        _factory.Dispose();
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }

    [Fact]
    public async Task Post_a_png_returns_201_with_the_new_asset()
    {
        var response = await UploadAsync("a.png", PngBytes, name: "Logo", kind: "raster");

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var asset = await ReadJsonAsync(response);
        Assert.Equal("Logo", asset.GetProperty("name").GetString());
        Assert.Equal("raster", asset.GetProperty("kind").GetString());
        Assert.Equal(".png", asset.GetProperty("extension").GetString());
        Assert.Equal(PngBytes.Length, asset.GetProperty("size").GetInt64());
    }

    [Fact]
    public async Task Post_with_a_blank_name_uses_the_file_name_without_extension()
    {
        var response = await UploadAsync("sunset.png", PngBytes, name: "", kind: "raster");

        var asset = await ReadJsonAsync(response);
        Assert.Equal("sunset", asset.GetProperty("name").GetString());
    }

    [Fact]
    public async Task Post_without_a_name_field_returns_400_today()
    {
        var response = await UploadAsync("sunset.png", PngBytes, name: null, kind: "raster");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Get_list_with_a_kind_includes_the_uploaded_asset()
    {
        var uploaded = await ReadJsonAsync(await UploadAsync("a.png", PngBytes, name: "Logo", kind: "raster"));

        var list = await ReadJsonArrayAsync("/api/assets?kind=raster");

        Assert.Single(list);
        Assert.Equal(uploaded.GetProperty("id").GetString(), list[0].GetProperty("id").GetString());
    }

    [Fact]
    public async Task Get_file_returns_the_bytes_with_the_image_content_type()
    {
        var uploaded = await ReadJsonAsync(await UploadAsync("a.png", PngBytes, name: "Logo", kind: "raster"));
        var id = uploaded.GetProperty("id").GetString();

        var response = await _client.GetAsync($"/api/assets/{id}/file");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("image/png", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(PngBytes, await response.Content.ReadAsByteArrayAsync());
    }

    [Fact]
    public async Task Delete_returns_204_and_the_asset_is_then_not_found()
    {
        var uploaded = await ReadJsonAsync(await UploadAsync("a.png", PngBytes, name: "Logo", kind: "raster"));
        var id = uploaded.GetProperty("id").GetString();

        var deleteResponse = await _client.DeleteAsync($"/api/assets/{id}");
        var getResponse = await _client.GetAsync($"/api/assets/{id}");

        Assert.Equal(HttpStatusCode.NoContent, deleteResponse.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, getResponse.StatusCode);
    }

    [Fact]
    public async Task Post_an_svg_as_raster_returns_400_with_an_error_message()
    {
        var response = await UploadAsync("logo.svg", "<svg/>"u8.ToArray(), name: "Logo", kind: "raster");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await ReadJsonAsync(response);
        Assert.Equal(JsonValueKind.String, body.GetProperty("error").ValueKind);
    }

    [Fact]
    public async Task Get_list_with_an_unknown_kind_returns_400_with_an_error_message()
    {
        var response = await _client.GetAsync("/api/assets?kind=nope");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await ReadJsonAsync(response);
        Assert.Equal(JsonValueKind.String, body.GetProperty("error").ValueKind);
    }

    [Fact]
    public async Task Unknown_api_route_returns_404()
    {
        var response = await _client.GetAsync("/api/unknown");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    // ----- helpers -----

    private async Task<HttpResponseMessage> UploadAsync(string fileName, byte[] bytes, string? name, string kind)
    {
        using var form = new MultipartFormDataContent();
        if (name is not null)
            form.Add(new StringContent(name), "name");
        form.Add(new StringContent(kind), "kind");

        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        form.Add(file, "file", fileName);

        return await _client.PostAsync("/api/assets", form);
    }

    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage response)
    {
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return document.RootElement.Clone();
    }

    private async Task<List<JsonElement>> ReadJsonArrayAsync(string url)
    {
        var response = await _client.GetAsync(url);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var array = await ReadJsonAsync(response);
        return array.EnumerateArray().ToList();
    }

    /// <summary>Points the app's asset folder at a temporary directory and runs it as Development.</summary>
    private sealed class AppFactory(string dataPath) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("Storage:DataPath", dataPath);
        }
    }
}
