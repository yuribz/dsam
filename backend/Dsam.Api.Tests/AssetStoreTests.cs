using Dsam.Api.Models;
using Dsam.Api.Services;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Xunit;

namespace Dsam.Api.Tests;

public sealed class AssetStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "dsam-store-tests-" + Guid.NewGuid());
    private readonly IConfiguration _config;
    private readonly IWebHostEnvironment _env;

    public AssetStoreTests()
    {
        _config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Storage:DataPath"] = _root })
            .Build();
        _env = new FakeEnvironment(_root);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }

    [Fact]
    public async Task CreateAsync_writes_the_file_and_sets_its_size()
    {
        var store = NewStore();

        var asset = await store.CreateAsync("Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));

        Assert.Equal(FivePixelBytes.Length, asset.Size);
        Assert.Equal(FivePixelBytes, File.ReadAllBytes(store.FilePath(asset)));
    }

    [Fact]
    public async Task List_with_a_kind_returns_only_assets_of_that_kind()
    {
        var store = NewStore();
        var image = await store.CreateAsync("Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));
        await store.CreateAsync("Song", AssetKind.Audio, ".mp3", new MemoryStream(FivePixelBytes));

        var raster = store.List(AssetKind.Raster);

        Assert.Equal([image.Id], raster.Select(a => a.Id));
    }

    [Fact]
    public async Task List_without_a_kind_returns_every_asset()
    {
        var store = NewStore();
        await store.CreateAsync("Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));
        await store.CreateAsync("Song", AssetKind.Audio, ".mp3", new MemoryStream(FivePixelBytes));

        Assert.Equal(2, store.List(null).Count);
    }

    [Fact]
    public async Task List_puts_the_most_recently_updated_asset_first()
    {
        var store = NewStore();
        var first = await store.CreateAsync("First", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));
        await Task.Delay(20); // keep timestamps distinct on coarse clocks
        var second = await store.CreateAsync("Second", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));
        await Task.Delay(20);
        await store.UpdateAsync(first.Id, "Renamed", null, null);

        var ids = store.List(null).Select(a => a.Id).ToList();

        Assert.Equal([first.Id, second.Id], ids);
    }

    [Fact]
    public void Get_with_an_unknown_id_returns_null()
    {
        var store = NewStore();

        Assert.Null(store.Get(Guid.NewGuid()));
    }

    [Fact]
    public async Task UpdateAsync_renames_and_trims_the_name()
    {
        var store = NewStore();
        var asset = await store.CreateAsync("Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));

        var updated = await store.UpdateAsync(asset.Id, "  Banner  ", null, null);

        Assert.Equal("Banner", updated!.Name);
        Assert.Equal("Banner", store.Get(asset.Id)!.Name);
    }

    [Fact]
    public async Task UpdateAsync_with_a_blank_name_keeps_the_old_name()
    {
        var store = NewStore();
        var asset = await store.CreateAsync("Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));

        var updated = await store.UpdateAsync(asset.Id, "   ", null, null);

        Assert.Equal("Logo", updated!.Name);
    }

    [Fact]
    public async Task UpdateAsync_with_new_content_and_extension_replaces_the_file_and_deletes_the_old_one()
    {
        var store = NewStore();
        var asset = await store.CreateAsync("Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));
        var oldPath = store.FilePath(asset);
        var newBytes = new byte[] { 9, 8, 7 };

        var updated = await store.UpdateAsync(asset.Id, null, ".webp", new MemoryStream(newBytes));

        Assert.False(File.Exists(oldPath));
        Assert.Equal(".webp", updated!.Extension);
        Assert.Equal(newBytes.Length, updated.Size);
        Assert.Equal(newBytes, File.ReadAllBytes(store.FilePath(updated)));
    }

    [Fact]
    public async Task UpdateAsync_with_an_unknown_id_returns_null()
    {
        var store = NewStore();

        var result = await store.UpdateAsync(Guid.NewGuid(), "Name", null, null);

        Assert.Null(result);
    }

    [Fact]
    public async Task DeleteAsync_removes_the_file_and_returns_true()
    {
        var store = NewStore();
        var asset = await store.CreateAsync("Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));
        var path = store.FilePath(asset);

        var deleted = await store.DeleteAsync(asset.Id);

        Assert.True(deleted);
        Assert.False(File.Exists(path));
        Assert.Null(store.Get(asset.Id));
    }

    [Fact]
    public async Task DeleteAsync_twice_returns_false_the_second_time()
    {
        var store = NewStore();
        var asset = await store.CreateAsync("Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));
        await store.DeleteAsync(asset.Id);

        var secondDelete = await store.DeleteAsync(asset.Id);

        Assert.False(secondDelete);
    }

    [Fact]
    public async Task A_new_store_over_the_same_folder_reloads_the_index()
    {
        var first = NewStore();
        var asset = await first.CreateAsync("Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes));

        var reloaded = NewStore();

        Assert.True(File.Exists(Path.Combine(_root, "index.json")));
        var loaded = reloaded.Get(asset.Id);
        Assert.NotNull(loaded);
        Assert.Equal("Logo", loaded.Name);
        Assert.Equal(AssetKind.Raster, loaded.Kind);
        Assert.Equal(".png", loaded.Extension);
    }

    private static readonly byte[] FivePixelBytes = [1, 2, 3, 4, 5];

    private AssetStore NewStore() => new(_config, _env);

    /// <summary>The only parts of IWebHostEnvironment the store touches are the content root path.</summary>
    private sealed class FakeEnvironment(string contentRoot) : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "Dsam.Api.Tests";
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
        public string ContentRootPath { get; set; } = contentRoot;
        public string EnvironmentName { get; set; } = "Development";
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string WebRootPath { get; set; } = contentRoot;
    }
}
