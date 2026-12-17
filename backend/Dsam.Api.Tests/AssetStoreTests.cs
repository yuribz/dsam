using Dsam.Api.Models;
using Dsam.Api.Services;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Xunit;

namespace Dsam.Api.Tests;

public sealed class AssetStoreTests : IDisposable
{
    private const long NoLimit = long.MaxValue;

    private static readonly Guid Owner = Guid.NewGuid();
    private static readonly Guid SomeoneElse = Guid.NewGuid();

    private readonly string _root = Path.Combine(Path.GetTempPath(), "dsam-store-tests-" + Guid.NewGuid());
    private readonly IConfiguration _config;
    private readonly IWebHostEnvironment _env;

    public AssetStoreTests()
    {
        _config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Storage:DataPath"] = _root })
            .Build();
        _env = new FakeEnvironment(_root);

        // Assets refer to their owner, so the owners have to exist.
        using var connection = new Database(_config, _env).Open();
        foreach (var id in new[] { Owner, SomeoneElse })
            connection.Command("INSERT INTO users VALUES ($id, $id, '')", ("$id", id)).ExecuteNonQuery();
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

        var asset = await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);

        Assert.Equal(FivePixelBytes.Length, asset.Size);
        Assert.Equal(FivePixelBytes, File.ReadAllBytes(store.FilePath(asset)));
    }

    [Fact]
    public async Task List_with_a_kind_returns_only_assets_of_that_kind()
    {
        var store = NewStore();
        var image = await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);
        await store.CreateAsync(Owner, "Song", AssetKind.Audio, ".mp3", new MemoryStream(FivePixelBytes), NoLimit);

        var raster = store.List(Owner, AssetKind.Raster);

        Assert.Equal([image.Id], raster.Select(a => a.Id));
    }

    [Fact]
    public async Task List_without_a_kind_returns_every_asset()
    {
        var store = NewStore();
        await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);
        await store.CreateAsync(Owner, "Song", AssetKind.Audio, ".mp3", new MemoryStream(FivePixelBytes), NoLimit);

        Assert.Equal(2, store.List(Owner, null).Count);
    }

    [Fact]
    public async Task List_puts_the_most_recently_updated_asset_first()
    {
        var store = NewStore();
        var first = await store.CreateAsync(Owner, "First", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);
        await Task.Delay(20); // keep timestamps distinct on coarse clocks
        var second = await store.CreateAsync(Owner, "Second", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);
        await Task.Delay(20);
        await store.UpdateAsync(Owner, first.Id, "Renamed", null, null, NoLimit);

        var ids = store.List(Owner, null).Select(a => a.Id).ToList();

        Assert.Equal([first.Id, second.Id], ids);
    }

    [Fact]
    public void Get_with_an_unknown_id_returns_null()
    {
        var store = NewStore();

        Assert.Null(store.Get(Owner, Guid.NewGuid()));
    }

    [Fact]
    public async Task UpdateAsync_renames_and_trims_the_name()
    {
        var store = NewStore();
        var asset = await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);

        var updated = await store.UpdateAsync(Owner, asset.Id, "  Banner  ", null, null, NoLimit);

        Assert.Equal("Banner", updated!.Name);
        Assert.Equal("Banner", store.Get(Owner, asset.Id)!.Name);
    }

    [Fact]
    public async Task UpdateAsync_with_a_blank_name_keeps_the_old_name()
    {
        var store = NewStore();
        var asset = await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);

        var updated = await store.UpdateAsync(Owner, asset.Id, "   ", null, null, NoLimit);

        Assert.Equal("Logo", updated!.Name);
    }

    [Fact]
    public async Task UpdateAsync_with_new_content_and_extension_replaces_the_file_and_deletes_the_old_one()
    {
        var store = NewStore();
        var asset = await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);
        var oldPath = store.FilePath(asset);
        var newBytes = new byte[] { 9, 8, 7 };

        var updated = await store.UpdateAsync(Owner, asset.Id, null, ".webp", new MemoryStream(newBytes), NoLimit);

        Assert.False(File.Exists(oldPath));
        Assert.Equal(".webp", updated!.Extension);
        Assert.Equal(newBytes.Length, updated.Size);
        Assert.Equal(newBytes, File.ReadAllBytes(store.FilePath(updated)));
    }

    [Fact]
    public async Task UpdateAsync_with_an_unknown_id_returns_null()
    {
        var store = NewStore();

        var result = await store.UpdateAsync(Owner, Guid.NewGuid(), "Name", null, null, NoLimit);

        Assert.Null(result);
    }

    [Fact]
    public async Task DeleteAsync_removes_the_file_and_returns_true()
    {
        var store = NewStore();
        var asset = await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);
        var path = store.FilePath(asset);

        var deleted = await store.DeleteAsync(Owner, asset.Id);

        Assert.True(deleted);
        Assert.False(File.Exists(path));
        Assert.Null(store.Get(Owner, asset.Id));
    }

    [Fact]
    public async Task DeleteAsync_twice_returns_false_the_second_time()
    {
        var store = NewStore();
        var asset = await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);
        await store.DeleteAsync(Owner, asset.Id);

        var secondDelete = await store.DeleteAsync(Owner, asset.Id);

        Assert.False(secondDelete);
    }

    [Fact]
    public async Task A_new_store_over_the_same_folder_reloads_the_index()
    {
        var first = NewStore();
        var asset = await first.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);

        var reloaded = NewStore();

        Assert.True(File.Exists(Path.Combine(_root, "dsam.db")));
        var loaded = reloaded.Get(Owner, asset.Id);
        Assert.NotNull(loaded);
        Assert.Equal("Logo", loaded.Name);
        Assert.Equal(AssetKind.Raster, loaded.Kind);
        Assert.Equal(".png", loaded.Extension);
    }

    [Fact]
    public async Task Another_user_cannot_see_change_or_delete_the_asset()
    {
        var store = NewStore();
        var asset = await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), NoLimit);

        Assert.Empty(store.List(SomeoneElse, null));
        Assert.Null(store.Get(SomeoneElse, asset.Id));
        Assert.Null(await store.UpdateAsync(SomeoneElse, asset.Id, "Mine now", ".png", new MemoryStream([9]), NoLimit));
        Assert.False(await store.DeleteAsync(SomeoneElse, asset.Id));

        Assert.Equal("Logo", store.Get(Owner, asset.Id)!.Name);
        Assert.Equal(FivePixelBytes, File.ReadAllBytes(store.FilePath(asset)));
    }

    [Fact]
    public async Task Assets_from_the_old_index_json_are_hidden_until_claimed()
    {
        var id = WriteOldIndex();
        var store = NewStore();

        Assert.Empty(store.List(Owner, null));
        await store.ClaimUnownedAsync(Owner);

        Assert.Equal("Old drawing", store.Get(Owner, id)!.Name);
        Assert.Empty(store.List(SomeoneElse, null));
    }

    [Fact]
    public async Task The_old_index_json_is_imported_once_and_left_in_place()
    {
        var id = WriteOldIndex();
        var store = NewStore();
        await store.ClaimUnownedAsync(Owner);
        await store.DeleteAsync(Owner, id);

        var restarted = NewStore();
        await restarted.ClaimUnownedAsync(Owner);

        Assert.Empty(restarted.List(Owner, null)); // a deleted asset does not come back
        Assert.True(File.Exists(Path.Combine(_root, "index.json")));
    }

    [Fact]
    public async Task The_limit_counts_every_kind_of_asset_together()
    {
        var store = NewStore();
        await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", Bytes(4), limit: 10);
        await store.CreateAsync(Owner, "Song", AssetKind.Audio, ".wav", Bytes(6), limit: 10);

        await Assert.ThrowsAsync<StorageLimitException>(() =>
            store.CreateAsync(Owner, "Cube", AssetKind.Model, ".glb", Bytes(1), limit: 10));

        Assert.Equal(10, store.UsedBytes(Owner));
        Assert.Equal(2, Directory.GetFiles(Path.Combine(_root, "files")).Length); // nothing left behind
    }

    [Fact]
    public async Task Each_user_has_their_own_allowance()
    {
        var store = NewStore();
        await store.CreateAsync(Owner, "Full", AssetKind.Raster, ".png", Bytes(10), limit: 10);

        await store.CreateAsync(SomeoneElse, "Fine", AssetKind.Raster, ".png", Bytes(10), limit: 10);
    }

    [Fact]
    public async Task An_overwrite_counts_only_the_difference_in_size()
    {
        var store = NewStore();
        var asset = await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", Bytes(8), limit: 10);

        var updated = await store.UpdateAsync(Owner, asset.Id, null, ".png", Bytes(10), limit: 10);

        Assert.Equal(10, updated!.Size);
    }

    [Theory]
    [InlineData(".png")]
    [InlineData(".webp")]
    public async Task A_refused_overwrite_leaves_the_old_file_as_it_was(string newExtension)
    {
        var store = NewStore();
        var asset = await store.CreateAsync(Owner, "Logo", AssetKind.Raster, ".png", new MemoryStream(FivePixelBytes), limit: 10);

        await Assert.ThrowsAsync<StorageLimitException>(() =>
            store.UpdateAsync(Owner, asset.Id, null, newExtension, Bytes(11), limit: 10));

        Assert.Equal(asset, store.Get(Owner, asset.Id));
        Assert.Equal(FivePixelBytes, File.ReadAllBytes(Assert.Single(Directory.GetFiles(Path.Combine(_root, "files")))));
    }

    [Fact]
    public async Task Someone_over_their_limit_can_still_save_a_smaller_version()
    {
        var store = NewStore();
        var asset = await store.CreateAsync(Owner, "Big", AssetKind.Raster, ".png", Bytes(20), NoLimit);

        var updated = await store.UpdateAsync(Owner, asset.Id, null, ".png", Bytes(15), limit: 10);

        Assert.Equal(15, updated!.Size);
    }

    [Fact]
    public async Task Nothing_is_transferred_to_a_user_who_is_already_over_their_limit()
    {
        var store = NewStore();
        await store.CreateAsync(Owner, "Big", AssetKind.Raster, ".png", Bytes(11), NoLimit);
        await store.CreateAsync(SomeoneElse, "Guest work", AssetKind.Raster, ".png", Bytes(3), NoLimit);

        await store.TransferAsync(SomeoneElse, Owner, limit: 10);

        Assert.Single(store.List(Owner, null));
    }

    private static MemoryStream Bytes(int count) => new(new byte[count]);

    private Guid WriteOldIndex()
    {
        var id = Guid.NewGuid();
        File.WriteAllText(Path.Combine(_root, "index.json"), $$"""
            [{ "id": "{{id}}", "name": "Old drawing", "kind": "raster", "extension": ".png", "size": 5,
               "createdUtc": "2026-01-02T03:04:05Z", "updatedUtc": "2026-01-02T03:04:05Z" }]
            """);
        return id;
    }

    private static readonly byte[] FivePixelBytes = [1, 2, 3, 4, 5];

    private AssetStore NewStore() => new(new Database(_config, _env));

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
