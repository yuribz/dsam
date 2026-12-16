namespace Dsam.Api.Endpoints;

/// <summary>
/// Error responses. Every error with a message has the body <c>{ "error": "..." }</c>, which the frontend reads,
/// so the shape is defined here and nowhere else.
/// </summary>
internal static class ApiErrors
{
    public static IResult BadRequest(string message) => Results.BadRequest(new { error = message });

    public static IResult NotFound(string message) => Results.NotFound(new { error = message });

    public static IResult Status(string message, int statusCode) =>
        Results.Json(new { error = message }, statusCode: statusCode);
}
