namespace Dsam.Api.Services;

/// <summary>The built-in converters: which tool each one uses, and which inputs and outputs it accepts.</summary>
public static class ConverterSpecs
{
    private static OutputFormat Format(string id, string toolId, string mime, params string[] extra) =>
        new(id, toolId, mime, extra);

    // Dictionary keys are case-insensitive, so "PNG" and "png" both work in a request.
    private static Dictionary<string, T> CaseInsensitiveMap<T>(params (string Key, T Value)[] items) =>
        items.ToDictionary(i => i.Key, i => i.Value, StringComparer.OrdinalIgnoreCase);

    /// <summary>3D models via the Assimp CLI. In Docker: apt-get install assimp-utils.</summary>
    public static readonly ConverterSpec Model = new(
        "model", new("Converters:AssimpPath", "assimp", ["version"]), TimeSpan.FromSeconds(30),
        Inputs: CaseInsensitiveMap((".glb", "glb")),
        Outputs: CaseInsensitiveMap(
            ("fbx", Format("fbx", "fbx", "application/octet-stream")),
            ("obj", Format("obj", "obj", "text/plain")),
            ("stl", Format("stl", "stl", "model/stl")),
            ("ply", Format("ply", "ply", "application/octet-stream")),
            ("dae", Format("dae", "collada", "model/vnd.collada+xml"))),
        BuildArgs: (input, _, output, fmt) => ["export", input, output, "-f" + fmt.ToolId]);

    /// <summary>
    /// Raster images via ImageMagick 7 (`magick`). Input and output both carry an explicit format prefix
    /// ("png:file"), which stops ImageMagick guessing the type from content. That guessing is how crafted
    /// files reach its more dangerous coders. Resource limits cap memory and size.
    /// In Docker: apt-get install imagemagick.
    /// </summary>
    public static readonly ConverterSpec Image = new(
        "image", new("Converters:MagickPath", "magick", ["-version"], Fallbacks: ["convert"]), TimeSpan.FromSeconds(30),
        Inputs: CaseInsensitiveMap((".png", "png"), (".jpg", "jpeg"), (".jpeg", "jpeg"), (".bmp", "bmp"), (".gif", "gif"), (".webp", "webp")),
        Outputs: CaseInsensitiveMap(
            ("png", Format("png", "png", "image/png")),
            ("jpg", Format("jpg", "jpeg", "image/jpeg", "-background", "white", "-alpha", "remove", "-alpha", "off", "-quality", "90")),
            ("bmp", Format("bmp", "bmp", "image/bmp", "-background", "white", "-alpha", "remove", "-alpha", "off")),
            ("gif", Format("gif", "gif", "image/gif")),
            ("webp", Format("webp", "webp", "image/webp", "-quality", "90"))),
        BuildArgs: (input, inTag, output, fmt) =>
        [
            "-limit", "memory", "256MiB", "-limit", "map", "512MiB",
            "-limit", "width", "16000", "-limit", "height", "16000", "-limit", "time", "25",
            $"{inTag}:{input}[0]", // [0] = first frame only (animated GIF/WebP -> still)
            .. fmt.ExtraArgs,
            $"{fmt.ToolId}:{output}",
        ]);

    /// <summary>
    /// Audio via SoX. Ogg Vorbis, Opus, FLAC and MP3 (patents expired in 2017; LAME is open source) plus WAV.
    /// SoX can read Opus but not write it, so Opus output uses `opusenc` (package opus-tools) and only
    /// accepts WAV or FLAC input.
    /// In Docker: apt-get install sox libsox-fmt-all opus-tools.
    /// </summary>
    public static readonly ConverterSpec Audio = new(
        "audio", new("Converters:SoxPath", "sox", ["--version"]), TimeSpan.FromSeconds(120),
        Inputs: CaseInsensitiveMap((".wav", "wav"), (".flac", "flac"), (".ogg", "ogg"), (".mp3", "mp3")), // Opus is output-only: Ubuntu/Debian SoX cannot read it
        Outputs: CaseInsensitiveMap(
            ("wav", Format("wav", "wav", "audio/wav")),
            ("ogg", Format("ogg", "ogg", "audio/ogg", "-C", "5")),
            ("opus", new OutputFormat("opus", "opus", "audio/ogg", [],
                Tool: new("Converters:OpusencPath", "opusenc", ["--version"]),
                BuildArgs: (input, output) => ["--quiet", input, output],
                OnlyInputs: [".wav", ".flac"])),
            ("flac", Format("flac", "flac", "audio/flac")),
            ("mp3", Format("mp3", "mp3", "audio/mpeg", "-C", "192"))),
        BuildArgs: (input, inTag, output, fmt) =>
            ["-V1", "-t", inTag, input, "-t", fmt.ToolId, .. fmt.ExtraArgs, output]);

    public static readonly ConverterSpec[] All = [Model, Image, Audio];
}
