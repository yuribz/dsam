using System.Text.Json;
using Dsam.Api.Models;

namespace Dsam.Api.Services;

public interface IAssetStore
{
    IReadOnlyList<Asset> List(AssetKind? kind);
    Asset? Get(Guid id);
    string FilePath(Asset asset);
    Task<Asset> CreateAsync(string name, AssetKind kind, string extension, Stream content);
    Task<Asset?> UpdateAsync(Guid id, string? name, string? extension, Stream? content);
    Task<bool> DeleteAsync(Guid id);
}

/// <summary>
/// Keeps assets in memory and persists them to a folder:
///   {root}/index.json      metadata for every asset
///   {root}/files/{id}.ext  the actual bytes
/// Good enough for a prototype; swap for SQLite/EF Core later.
/// </summary>
public sealed class AssetStore : IAssetStore
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Converters = { JsonDefaults.EnumsAsCamelCase() },
    };

    private readonly string _filesDir;
    private readonly string _indexPath;
    private readonly Dictionary<Guid, Asset> _assets = [];

    // One writer at a time: each change rewrites the index, and two rewrites must not interleave.
    private readonly SemaphoreSlim _gate = new(1, 1);

    public AssetStore(IConfiguration config, IWebHostEnvironment env)
    {
        var root = Path.GetFullPath(Path.Combine(env.ContentRootPath, config["Storage:DataPath"] ?? config["Storage:Path"] ?? "data"));
        _filesDir = Path.Combine(root, "files");
        _indexPath = Path.Combine(root, "index.json");
        Directory.CreateDirectory(_filesDir);

        if (File.Exists(_indexPath))
        {
            var items = JsonSerializer.Deserialize<List<Asset>>(File.ReadAllText(_indexPath), JsonOptions) ?? [];
            foreach (var asset in items)
                _assets[asset.Id] = asset;
        }
    }

    public IReadOnlyList<Asset> List(AssetKind? kind) =>
        [.. _assets.Values
            .Where(a => kind is null || a.Kind == kind)
            .OrderByDescending(a => a.UpdatedUtc)];

    public Asset? Get(Guid id) => _assets.GetValueOrDefault(id);

    public string FilePath(Asset asset) => Path.Combine(_filesDir, asset.Id + asset.Extension);

    public Task<Asset> CreateAsync(string name, AssetKind kind, string extension, Stream content) =>
        LockedAsync<Asset>(async () =>
        {
            var now = DateTime.UtcNow;
            var asset = new Asset(Guid.NewGuid(), name, kind, extension, 0, now, now);

            await WriteFileAsync(FilePath(asset), content);
            asset = asset with { Size = new FileInfo(FilePath(asset)).Length };
            _assets[asset.Id] = asset;
            await SaveIndexAsync();
            return asset;
        });

    public Task<Asset?> UpdateAsync(Guid id, string? name, string? extension, Stream? content) =>
        LockedAsync<Asset?>(async () =>
        {
            if (!_assets.TryGetValue(id, out var current))
                return null;

            var updated = current with
            {
                Name = string.IsNullOrWhiteSpace(name) ? current.Name : name.Trim(),
                Extension = extension ?? current.Extension,
                UpdatedUtc = DateTime.UtcNow,
            };

            if (content is not null)
            {
                // The extension may have changed, so the new bytes go to a new path and the old file is removed.
                var oldPath = FilePath(current);
                await WriteFileAsync(FilePath(updated), content);
                if (!string.Equals(oldPath, FilePath(updated), StringComparison.OrdinalIgnoreCase) && File.Exists(oldPath))
                    File.Delete(oldPath);
            }

            updated = updated with { Size = new FileInfo(FilePath(updated)).Length };
            _assets[id] = updated;
            await SaveIndexAsync();
            return updated;
        });

    public Task<bool> DeleteAsync(Guid id) =>
        LockedAsync<bool>(async () =>
        {
            if (!_assets.Remove(id, out var removed))
                return false;

            var path = FilePath(removed);
            if (File.Exists(path))
                File.Delete(path);
            await SaveIndexAsync();
            return true;
        });

    /// <summary>Runs one change while holding the write gate, releasing it even if the change throws.</summary>
    private async Task<T> LockedAsync<T>(Func<Task<T>> work)
    {
        await _gate.WaitAsync();
        try
        {
            return await work();
        }
        finally
        {
            _gate.Release();
        }
    }

    // Write to a temp file first, then swap it in, so a crash never leaves half a file.
    private static async Task WriteFileAsync(string path, Stream content)
    {
        var temp = path + ".tmp";
        await using (var fs = File.Create(temp))
            await content.CopyToAsync(fs);
        File.Move(temp, path, overwrite: true);
    }

    private async Task SaveIndexAsync()
    {
        var json = JsonSerializer.Serialize(_assets.Values.ToList(), JsonOptions);
        var temp = _indexPath + ".tmp";
        await File.WriteAllTextAsync(temp, json);
        File.Move(temp, _indexPath, overwrite: true);
    }
}
