using System.Net;
using System.Net.Sockets;
using Dsam.Api;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Hosting;
using Photino.NET;

namespace Dsam.Desktop;

internal static class Program
{
    // The page's origin includes the port, and the browser storage (theme) belongs to the origin,
    // so use the same port each launch when it is free.
    private const int PreferredPort = 47821;

    // Photino needs a single-threaded apartment on Windows, so Main is explicit and never awaits.
    [STAThread]
    private static int Main(string[] args)
    {
        var dataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData, Environment.SpecialFolderOption.Create),
            "dsam");
        Directory.CreateDirectory(dataDir);

        // Two copies would overwrite each other's index.json, so only one may run.
        using var instanceLock = TryLock(Path.Combine(dataDir, ".lock"));
        if (instanceLock is null)
        {
            Console.Error.WriteLine("DSAM is already running.");
            return 1;
        }

        var guard = new LocalGuard();
        var app = DsamApp.Build(
            new WebApplicationOptions
            {
                Args = args,
                ContentRootPath = AppContext.BaseDirectory, // not the folder the user launched from
                WebRootPath = "wwwroot",
            },
            guard.InvokeAsync);

        app.Configuration["Storage:DataPath"] ??= dataDir; // env Storage__DataPath still wins
        app.Urls.Clear();
        app.Urls.Add($"http://127.0.0.1:{(IsFree(PreferredPort) ? PreferredPort : 0)}");
        var window = new PhotinoWindow()
            .SetLogVerbosity(0) // its log would print the launch token
            .SetTitle("DSAM")
            .SetUseOsDefaultSize(false)
            .SetSize(1280, 800)
            .Center();

        app.MapPost("/api/desktop/download", async (HttpContext context, string name) =>
        {
            var path = await Downloads.SaveAsync(context, name);
            window.Invoke(() => window.SendNotification("Exported from DSAM", path));
            return Results.Ok();
        });

        app.Start();

        // Ctrl+C and `kill` stop the web host, which knows nothing about the window: close that too.
        var closed = false;
        app.Lifetime.ApplicationStopping.Register(() =>
        {
            if (!closed) window.Invoke(window.Close);
        });

        try
        {
            window.Load(new Uri($"{app.Urls.First()}/?token={guard.Token}")).WaitForClose();
        }
        finally
        {
            closed = true;
            app.StopAsync().GetAwaiter().GetResult();
        }
        return 0;
    }

    private static FileStream? TryLock(string path)
    {
        try { return new FileStream(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
        catch (IOException) { return null; }
    }

    private static bool IsFree(int port)
    {
        try
        {
            using var probe = new TcpListener(IPAddress.Loopback, port);
            probe.Start();
            return true;
        }
        catch (SocketException) { return false; }
    }
}
