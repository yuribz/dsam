using System.Text.Json;
using System.Text.Json.Serialization;

namespace Dsam.Api;

/// <summary>JSON settings shared by the HTTP API and the on-disk index, so both spell enums the same way.</summary>
public static class JsonDefaults
{
    /// <summary>Enums as camelCase names: "raster", "vector", ... (the frontend depends on these).</summary>
    public static JsonStringEnumConverter EnumsAsCamelCase() =>
        new(JsonNamingPolicy.CamelCase);
}
