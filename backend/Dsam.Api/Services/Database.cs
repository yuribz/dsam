using Microsoft.Data.Sqlite;

namespace Dsam.Api.Services;

/// <summary>The SQLite database, {data folder}/dsam.db. Created with its tables on first use.</summary>
public sealed class Database
{
    private const string Schema = """
        CREATE TABLE IF NOT EXISTS users (
            id          TEXT PRIMARY KEY,
            email       TEXT NOT NULL UNIQUE,
            created_utc TEXT NOT NULL
        );

        -- owner_id is NULL only for assets saved before there were accounts. Nobody sees those until they are claimed.
        CREATE TABLE IF NOT EXISTS assets (
            id          TEXT PRIMARY KEY,
            owner_id    TEXT REFERENCES users(id),
            name        TEXT    NOT NULL,
            kind        TEXT    NOT NULL,
            extension   TEXT    NOT NULL,
            size        INTEGER NOT NULL,
            created_utc TEXT    NOT NULL,
            updated_utc TEXT    NOT NULL
        );
        CREATE INDEX IF NOT EXISTS assets_by_owner ON assets (owner_id, updated_utc);

        CREATE TABLE IF NOT EXISTS login_codes (
            id          INTEGER PRIMARY KEY,
            email       TEXT    NOT NULL,
            code_hash   TEXT    NOT NULL,
            created_utc TEXT    NOT NULL,
            expires_utc TEXT    NOT NULL,
            attempts    INTEGER NOT NULL DEFAULT 0,
            used        INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS login_codes_by_email ON login_codes (email);

        CREATE TABLE IF NOT EXISTS meta (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """;

    private readonly string _connectionString;

    public Database(IConfiguration config, IWebHostEnvironment env)
    {
        Folder = Path.GetFullPath(Path.Combine(env.ContentRootPath, config["Storage:DataPath"] ?? config["Storage:Path"] ?? "data"));
        Directory.CreateDirectory(Folder);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(Folder, "dsam.db") }.ToString();

        using var connection = Open();
        connection.Command(Schema).ExecuteNonQuery();
    }

    /// <summary>The data folder, which holds the database and the asset files.</summary>
    public string Folder { get; }

    /// <summary>A new open connection. The caller disposes it; pooling makes that cheap.</summary>
    public SqliteConnection Open()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        return connection;
    }
}

/// <summary>Shorthand for parameterised commands. Values always travel as parameters, never inside the SQL.</summary>
public static class SqliteExtensions
{
    public static SqliteCommand Command(
        this SqliteConnection connection, string sql, params (string Name, object? Value)[] parameters)
    {
        var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters)
            command.Parameters.AddWithValue(name, value switch
            {
                null => DBNull.Value,
                Guid id => id.ToString(),
                DateTime time => time.ToString("O"), // fixed width, so text order is time order
                Enum e => e.ToString(),
                _ => value,
            });
        return command;
    }
}
