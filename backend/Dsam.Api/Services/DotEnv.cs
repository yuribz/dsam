using Microsoft.Extensions.Configuration.Memory;

namespace Dsam.Api.Services;

/// <summary>
/// Reads KEY=value lines from a .env file into configuration, at the lowest priority:
/// a real environment variable with the same name always wins.
/// </summary>
public static class DotEnv
{
    /// <summary>
    /// Loads the first .env found in <paramref name="extraFolder"/>, then in the content root and its parents
    /// up to the root of the git checkout.
    /// </summary>
    public static void AddTo(IConfigurationBuilder config, string contentRoot, string? extraFolder)
    {
        var file = Folders(contentRoot, extraFolder).Select(f => Path.Combine(f, ".env")).FirstOrDefault(File.Exists);
        if (file is not null)
            config.Sources.Insert(0, new MemoryConfigurationSource { InitialData = Parse(File.ReadLines(file)) });
    }

    /// <summary>Blank lines and # comments are skipped; one pair of quotes around a value is removed.</summary>
    public static Dictionary<string, string?> Parse(IEnumerable<string> lines)
    {
        var values = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase);
        foreach (var raw in lines)
        {
            var line = raw.Trim();
            var equals = line.IndexOf('=');
            if (line.StartsWith('#') || equals <= 0) continue;

            var value = line[(equals + 1)..].Trim();
            if (value.Length >= 2 && value[0] is '"' or '\'' && value[^1] == value[0])
                value = value[1..^1];
            if (value.Length > 0)
                values[line[..equals].Trim()] = value;
        }
        return values;
    }

    private static IEnumerable<string> Folders(string contentRoot, string? extraFolder)
    {
        if (extraFolder is not null) yield return extraFolder;
        yield return contentRoot;

        // Only walk upwards inside a checkout, so a stray .env elsewhere on the disk is never picked up.
        var chain = new List<string>();
        for (var dir = new DirectoryInfo(contentRoot); dir is not null; dir = dir.Parent)
        {
            chain.Add(dir.FullName);
            if (Path.Exists(Path.Combine(dir.FullName, ".git")))
            {
                foreach (var folder in chain.Skip(1)) yield return folder;
                yield break;
            }
        }
    }
}
