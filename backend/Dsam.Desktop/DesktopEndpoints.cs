using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Photino.NET;

namespace Dsam.Desktop;

/// <summary>Endpoints that only the desktop shell can serve, because they need the native window.</summary>
internal static class DesktopEndpoints
{
    /// <summary>Saves an export into Downloads and shows a notification, which a browser page cannot do.</summary>
    public static void MapDesktopEndpoints(this IEndpointRouteBuilder app, PhotinoWindow window)
    {
        app.MapPost("/api/desktop/download", async (HttpContext context, string name) =>
        {
            var path = await Downloads.SaveAsync(context, name);
            window.Invoke(() => window.SendNotification("Exported from DSAM", path));
            return Results.Ok();
        });
    }
}
