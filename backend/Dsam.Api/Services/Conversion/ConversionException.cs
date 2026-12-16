namespace Dsam.Api.Services;

/// <summary>A conversion failure that the API reports with its own HTTP status code.</summary>
public sealed class ConversionException(string message, int statusCode = StatusCodes.Status500InternalServerError)
    : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}
