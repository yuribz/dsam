using System.Globalization;
using System.Text.Json;
using Dsam.Api.Models;
using Microsoft.Data.Sqlite;

namespace Dsam.Api.Services;

/// <summary>Saved assets. Every call names the user it is for, and only ever sees that user's assets.</summary>
public interface IAssetStore
{
    IReadOnlyList<Asset> List(Guid ownerId, AssetKind? kind);
    Asset? Get(Guid ownerId, Guid id);
    string FilePath(Asset asset);
    /// <summary>Total size in bytes of everything the user has saved, of every kind.</summary>
    long UsedBytes(Guid ownerId);
    /// <exception cref="StorageLimitException">The user's library would grow past <paramref name="limit"/>.</exception>
    Task<Asset> CreateAsync(Guid ownerId, string name, AssetKind kind, string extension, Stream content, long limit);
    /// <exception cref="StorageLimitException">The user's library would grow past <paramref name="limit"/>.</exception>
    Task<Asset?> UpdateAsync(Guid ownerId, Guid id, string? name, string? extension, Stream? content, long limit);
    Task<bool> DeleteAsync(Guid ownerId, Guid id);
    /// <summary>Gives every asset that has no owner (saved before there were accounts) to this user.</summary>
    Task ClaimUnownedAsync(Guid ownerId);
    /// <summary>Gives everything one user owns to another. Used when a guest signs in.
    /// Nothing moves if the receiving user is already over <paramref name="limit"/>, so signing in repeatedly
    /// as new guests can't be used to get around it.
    /// </summary>
    Task TransferAsync(Guid fromId, Guid toId, long limit);
}

/// <summary>
/// Keeps who owns what in SQLite and the bytes on disk:
///   {data}/dsam.db         one row per asset, with its owner
///   {data}/files/{id}.ext  the actual bytes
/// </summary>
public sealed class AssetStore : IAssetStore
{
    private const string Columns = "id, name, kind, extension, size, created_utc, updated_utc";

    private readonly Database _database;
    private readonly string _filesDir;

    // One writer at a time: a change touches both a file and its row, and two changes must not interleave.
    private readonly SemaphoreSlim _gate = new(1, 1);

    public AssetStore(Database database)
    {
        _database = database;
        _filesDir = Path.Combine(database.Folder, "files");
        Directory.CreateDirectory(_filesDir);
        ImportOldIndex();
    }

    public IReadOnlyList<Asset> List(Guid ownerId, AssetKind? kind)
    {
        using var connection = _database.Open();
        using var reader = connection.Command(
            $"""
            SELECT {Columns} FROM assets
            WHERE owner_id = $owner AND ($kind IS NULL OR kind = $kind)
            ORDER BY updated_utc DESC
            """,
            ("$owner", ownerId), ("$kind", kind)).ExecuteReader();

        var assets = new List<Asset>();
        while (reader.Read())
            assets.Add(ReadAsset(reader));
        return assets;
    }

    public Asset? Get(Guid ownerId, Guid id)
    {
        using var connection = _database.Open();
        using var reader = connection.Command(
            $"SELECT {Columns} FROM assets WHERE id = $id AND owner_id = $owner",
            ("$id", id), ("$owner", ownerId)).ExecuteReader();
        return reader.Read() ? ReadAsset(reader) : null;
    }

    public string FilePath(Asset asset) => Path.Combine(_filesDir, asset.Id + asset.Extension);

    public long UsedBytes(Guid ownerId)
    {
        using var connection = _database.Open();
        return (long)connection.Command(
            "SELECT COALESCE(SUM(size), 0) FROM assets WHERE owner_id = $owner", ("$owner", ownerId)).ExecuteScalar()!;
    }

    public Task<Asset> CreateAsync(Guid ownerId, string name, AssetKind kind, string extension, Stream content, long limit) =>
        LockedAsync<Asset>(async () =>
        {
            var now = DateTime.UtcNow;
            var asset = new Asset(Guid.NewGuid(), name, kind, extension, 0, now, now);

            asset = asset with { Size = await WriteFileAsync(FilePath(asset), content, ownerId, replacing: 0, limit) };

            using var connection = _database.Open();
            Insert(connection, asset, ownerId);
            return asset;
        });

    public Task<Asset?> UpdateAsync(Guid ownerId, Guid id, string? name, string? extension, Stream? content, long limit) =>
        LockedAsync<Asset?>(async () =>
        {
            if (Get(ownerId, id) is not { } current)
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
                var size = await WriteFileAsync(FilePath(updated), content, ownerId, replacing: current.Size, limit);
                updated = updated with { Size = size };
                if (!string.Equals(oldPath, FilePath(updated), StringComparison.OrdinalIgnoreCase) && File.Exists(oldPath))
                    File.Delete(oldPath);
            }

            using var connection = _database.Open();
            connection.Command(
                """
                UPDATE assets SET name = $name, extension = $extension, size = $size, updated_utc = $updated
                WHERE id = $id AND owner_id = $owner
                """,
                ("$name", updated.Name), ("$extension", updated.Extension), ("$size", updated.Size),
                ("$updated", updated.UpdatedUtc), ("$id", id), ("$owner", ownerId)).ExecuteNonQuery();
            return updated;
        });

    public Task<bool> DeleteAsync(Guid ownerId, Guid id) =>
        LockedAsync<bool>(() =>
        {
            if (Get(ownerId, id) is not { } asset)
                return Task.FromResult(false);

            using var connection = _database.Open();
            connection.Command(
                "DELETE FROM assets WHERE id = $id AND owner_id = $owner",
                ("$id", id), ("$owner", ownerId)).ExecuteNonQuery();

            var path = FilePath(asset);
            if (File.Exists(path))
                File.Delete(path);
            return Task.FromResult(true);
        });

    public Task ClaimUnownedAsync(Guid ownerId) =>
        LockedAsync(() =>
        {
            using var connection = _database.Open();
            return Task.FromResult(connection.Command(
                "UPDATE assets SET owner_id = $owner WHERE owner_id IS NULL", ("$owner", ownerId)).ExecuteNonQuery());
        });

    public Task TransferAsync(Guid fromId, Guid toId, long limit) =>
        LockedAsync(() =>
        {
            if (UsedBytes(toId) > limit) return Task.FromResult(0);

            using var connection = _database.Open();
            return Task.FromResult(connection.Command(
                "UPDATE assets SET owner_id = $to WHERE owner_id = $from", ("$from", fromId), ("$to", toId)).ExecuteNonQuery());
        });

    /// <summary>
    /// Before SQLite, the list of assets was {data}/index.json. It is copied in once, without an owner,
    /// and the file itself is left as it was.
    /// </summary>
    private void ImportOldIndex()
    {
        var indexPath = Path.Combine(_database.Folder, "index.json");
        if (!File.Exists(indexPath)) return;

        using var connection = _database.Open();
        using var transaction = connection.BeginTransaction();
        var firstTime = connection.Command(
            "INSERT OR IGNORE INTO meta (key, value) VALUES ('index_json_imported', $now)",
            ("$now", DateTime.UtcNow)).ExecuteNonQuery() == 1;
        if (!firstTime) return;

        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web) { Converters = { JsonDefaults.EnumsAsCamelCase() } };
        foreach (var asset in JsonSerializer.Deserialize<List<Asset>>(File.ReadAllText(indexPath), options) ?? [])
            Insert(connection, asset, ownerId: null);
        transaction.Commit();
    }

    private static void Insert(SqliteConnection connection, Asset asset, Guid? ownerId) =>
        connection.Command(
            $"INSERT INTO assets (owner_id, {Columns}) VALUES ($owner, $id, $name, $kind, $extension, $size, $created, $updated)",
            ("$owner", ownerId), ("$id", asset.Id), ("$name", asset.Name), ("$kind", asset.Kind), ("$extension", asset.Extension),
            ("$size", asset.Size), ("$created", asset.CreatedUtc), ("$updated", asset.UpdatedUtc)).ExecuteNonQuery();

    private static Asset ReadAsset(SqliteDataReader row) => new(
        Guid.Parse(row.GetString(0)),
        row.GetString(1),
        Enum.Parse<AssetKind>(row.GetString(2)),
        row.GetString(3),
        row.GetInt64(4),
        ParseTime(row.GetString(5)),
        ParseTime(row.GetString(6)));

    private static DateTime ParseTime(string text) =>
        DateTime.Parse(text, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind);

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

    /// <summary>
    /// Stores the bytes at <paramref name="path"/> and returns their size. They go to a temp file first and are only
    /// swapped in once complete and within the limit, so a crash or a refusal leaves the old file as it was.
    /// </summary>
    /// <param name="replacing">Size of the file these bytes take the place of, or 0 for a new asset.</param>
    private async Task<long> WriteFileAsync(string path, Stream content, Guid ownerId, long replacing, long limit)
    {
        var temp = path + ".tmp";
        try
        {
            await using (var fs = File.Create(temp))
                await content.CopyToAsync(fs);

            var size = new FileInfo(temp).Length;
            // Making a file smaller is always allowed, even for someone who is already over their limit.
            if (size > replacing && UsedBytes(ownerId) - replacing + size > limit)
                throw new StorageLimitException(limit);

            File.Move(temp, path, overwrite: true);
            return size;
        }
        finally
        {
            File.Delete(temp); // does nothing after a successful move
        }
    }
}
