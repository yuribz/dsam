using System.Net;
using System.Net.Sockets;
using Dsam.Api;
using Microsoft.AspNetCore.Builder;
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
        var dataDir = DataFolder();

        // Two copies would overwrite each other's index.json, so only one may run.
        using var instanceLock = TryLock(Path.Combine(dataDir, ".lock"));
        if (instanceLock is null)
        {
            Console.Error.WriteLine("DSAM is already running.");
            return 1;
        }

        var guard = new LocalGuard();
        var app = BuildServer(args, guard, dataDir);
        var window = CreateWindow();
        app.MapDesktopEndpoints(window);

        app.Start();
        ShowUntilClosed(app, window, guard);
        return 0;
    }

    /// <summary>The per-user folder for the asset index and saved files. Created if missing.</summary>
    private static string DataFolder()
    {
        var dataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData, Environment.SpecialFolderOption.Create),
            "dsam");
        Directory.CreateDirectory(dataDir);
        return dataDir;
    }

    /// <summary>The web host, bound to loopback and guarded by the launch token. Not started yet.</summary>
    private static WebApplication BuildServer(string[] args, LocalGuard guard, string dataDir)
    {
        var app = DsamApp.Build(
            new WebApplicationOptions
            {
                Args = args,
                ContentRootPath = AppContext.BaseDirectory, // not the folder the user launched from
                WebRootPath = "wwwroot",
            },
            guard.InvokeAsync,
            envFolder: dataDir);

        app.Configuration["Storage:DataPath"] ??= dataDir; // env Storage__DataPath still wins
        app.Urls.Clear();
        app.Urls.Add($"http://127.0.0.1:{(IsFree(PreferredPort) ? PreferredPort : 0)}");
        return app;
    }

    private static PhotinoWindow CreateWindow() =>
        new PhotinoWindow()
            .SetLogVerbosity(0) // its log would print the launch token
            .SetTitle("DSAM")
            .SetUseOsDefaultSize(false)
            .SetSize(1280, 800)
            .Center();

    /// <summary>Loads the app in the window and blocks until the window closes, then stops the server.</summary>
    private static void ShowUntilClosed(WebApplication app, PhotinoWindow window, LocalGuard guard)
    {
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
