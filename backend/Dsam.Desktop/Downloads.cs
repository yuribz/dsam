using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;

namespace Dsam.Desktop;

/// <summary>Writes exported files into the user's Downloads folder, as a browser would.</summary>
internal static class Downloads
{
    /// <summary>Returns the path written. Never overwrites: "a.png", then "a (1).png", and so on.</summary>
    public static async Task<string> SaveAsync(HttpContext context, string name)
    {
        // Exports are made by the page itself and can be bigger than the upload limit (long WAV mixes).
        if (context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
            limit.MaxRequestBodySize = null;

        var folder = Folder();
        Directory.CreateDirectory(folder);

        var clean = Path.GetFileName(name); // no folders: the file must stay inside Downloads
        if (clean is "" or "." or "..") clean = "export";
        var stem = Path.GetFileNameWithoutExtension(clean);
        var extension = Path.GetExtension(clean);

        var path = Path.Combine(folder, clean);
        for (var n = 1; File.Exists(path); n++)
            path = Path.Combine(folder, $"{stem} ({n}){extension}");

        await using var file = new FileStream(path, FileMode.CreateNew);
        await context.Request.Body.CopyToAsync(file, context.RequestAborted);
        return path;
    }

    /// <summary>Linux lets the user move or rename Downloads; that choice is recorded in user-dirs.dirs.</summary>
    private static string Folder()
    {
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var dirs = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "user-dirs.dirs");

        if (OperatingSystem.IsLinux() && File.Exists(dirs))
        {
            const string key = "XDG_DOWNLOAD_DIR=";
            var line = File.ReadLines(dirs).FirstOrDefault(l => l.StartsWith(key, StringComparison.Ordinal));
            if (line is not null)
                return line[key.Length..].Trim().Trim('"').Replace("$HOME", home);
        }
        return Path.Combine(home, "Downloads");
    }
}
