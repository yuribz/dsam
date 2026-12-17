# DSAM — Dead Simple Asset Manager

A quick-doodle asset editor with five modes: **Raster**, **Pixel**, **Vector**, **Audio**, **3D**.
Prototype stage: small, simple, and meant to be reshaped quickly.

- **Backend:** ASP.NET Core minimal API on .NET 10 (`backend/`)
- **Frontend:** Angular 22, standalone components + signals (`frontend/`)

## Run it

You need:

- .NET 10 SDK (`global.json` pins it)
- Node **22.22.3+** (or 24.15+). Angular 22 will not start on older Node. With nvm: `nvm use 22`
- Optional command-line tools for the server-side exports (see "Export formats" below):
  `assimp`, ImageMagick (`magick` or `convert`), `sox`, `opusenc`.
  Fedora: `sudo dnf install assimp ImageMagick sox opus-tools`.
  Debian/Ubuntu: `sudo apt install assimp-utils imagemagick sox libsox-fmt-all opus-tools`.
  Without them the app still works; the formats that need a missing tool are greyed out in the File menu.

First create your `.env` (see [Accounts](#accounts)); the API will not start without `JWT_SECRET`.

```bash
cp .env.example .env    # then set JWT_SECRET in it

# terminal 1: API on http://localhost:5078
cd backend/Dsam.Api
dotnet run

# terminal 2: UI on http://localhost:4200 (proxies /api to the API)
cd frontend
npm install
npx ng serve
```

Open http://localhost:4200.

### Tests

```bash
dotnet test backend/Dsam.sln                       # API: store, rules, converters, endpoints
cd frontend && npx ng test --watch=false --browsers=ChromeHeadless   # pure logic: paths, boolean ops, audio maths, SVG, flood fill
```

Karma needs Chrome or Chromium; point `CHROME_BIN` at it if it is not found.

Saved assets live in `backend/Dsam.Api/data/` (`dsam.db` + `files/`). Delete that folder to start fresh.

## Accounts

Signing in is optional. A visitor without an account is a **guest**: they get the same JWT cookie, with a random UUID
as the user id and no email, set as a session cookie so it is gone when the browser closes. Guests have a private
library like anyone else; if they sign in, what they saved moves into their account.

A library holds **10 MB for a guest and 50 MB for an account**, counting all modes together
(`Models/StorageLimits.cs`). A save that would go over is refused with 413; exports don't count.

Sign-in is by emailed code: enter your address, get a 6-digit code, type it in. The first sign-in creates the account.
Each user sees only the assets they saved.

- A signed-in session is a JWT (HS256, signed with `JWT_SECRET`) in an `HttpOnly`, `SameSite=Strict` cookie. Its payload holds
  the user's id, their email and the expiry, 30 days after sign-in. Signing out deletes the cookie.
- Codes work once, expire after 10 minutes and allow 5 guesses. An address can request 5 codes an hour, 30 s apart.
- Users and asset ownership are in SQLite (`dsam.db`, via `Microsoft.Data.Sqlite`).

Settings, read from the environment or from `.env` in the repository root (template: `.env.example`):

| Name | |
|---|---|
| `JWT_SECRET` | required, at least 32 characters (`openssl rand -base64 48`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | the mail server for sign-in codes. Without `SMTP_HOST`, Development prints the code to the console and other environments refuse to sign anyone in |
| `LEGACY_ASSETS_OWNER` | optional: the address that receives assets saved before accounts existed (imported from the old `index.json`, which is left in place) |

Serve it over HTTPS anywhere but localhost; the cookie is marked `Secure` only when the request arrives as HTTPS.

## Docker

One image serves the API and the built Angular app on port 8080.

```bash
docker compose up --build          # http://localhost:8080, reads .env
# or without compose
docker build -t dsam .
docker run -p 8080:8080 --env-file .env -v dsam-data:/data dsam
```

- Image: multi-stage. Node 22 builds Angular (`npm ci`, `ng build`, output `frontend/dist/frontend/browser`), the .NET 10 SDK publishes the API, and the final `aspnet:10.0` image (Ubuntu) holds the publish output, the Angular build in `wwwroot`, and the converters: `assimp-utils`, `imagemagick`, `sox` + `libsox-fmt-all`, `opus-tools`. No Blender or FFmpeg.
- Runs as a non-root user and listens on 8080. Unknown `/api/...` paths return 404; other paths fall back to `index.html`.
- Data: assets live in `/data` (`dsam.db` + `files/`), a volume (`dsam-data` in the compose file). Set a different location with `Storage__DataPath` (config key `Storage:DataPath`); without it the app uses `backend/Dsam.Api/data/` as before.

## Desktop app

`backend/Dsam.Desktop` is a [Photino](https://www.tryphotino.io/) window around the same API and Angular app, in one process.

```bash
cd frontend && npm install && npx ng build && cd ..     # the desktop build copies this into wwwroot/
dotnet run --project backend/Dsam.Desktop

# a folder you can copy elsewhere, with .NET included
dotnet publish backend/Dsam.Desktop -c Release -r linux-x64 --self-contained -o publish
./publish/dsam
```

- Rebuild the Angular app (`npx ng build`) after changing the frontend.
- Linux needs WebKitGTK 4.1 (Fedora: `webkit2gtk4.1`). Only Linux x64 has been tested.
- The export tools above are not bundled; install them on the machine that runs the app.
- It needs the same settings as the web version. Put the `.env` in `~/.local/share/dsam`; it runs as Production, so signing in needs SMTP set.
- Assets are saved in `~/.local/share/dsam` on Linux (`Storage__DataPath` overrides). This is a separate library from the web version's.
- Exports go to your Downloads folder, with a system notification. There is no save dialog.
- The server listens on 127.0.0.1 only, and accepts requests only from the app's own window (a token made at each launch).
- One copy can run at a time.

## What each mode does

Every editor has the same layout: a menu bar (File, the editor's own menus, Settings), a ribbon with the
options for the current tool, a toolbox on the left where the editor has tools, and a `?` cheat sheet.
The status bar shows roughly how much memory the open project takes (the work itself and its undo history).

Raster, Pixel and Vector have **up to three layers** (the panel on the right: add, delete, reorder, show/hide) and a
**canvas color** (View menu) for the background behind transparent areas. The canvas color is a viewing preference,
remembered in the browser and never saved or exported. Exports contain the visible layers. Saved drawings keep all
layers: vector as `<g>` groups in the SVG, raster and pixel inside a private chunk of an otherwise ordinary PNG.

**Raster** (`B` brush, `P` pencil, `E` eraser, `U` shapes, `G` fill, `I` eyedropper, `M` select)
- Brushes: round, soft, spray, marker (`1`–`4`, or press `B` again to cycle). Pencil is hard-edged, no anti-aliasing.
- Shapes: line, rectangle, ellipse; outline, fill or both. `Shift` constrains. `U` again cycles.
- Fill bucket (`G`): contiguous fill with a 0–64 tolerance slider; left click = primary, right click = secondary; one undo step.
- Eyedropper (`I`, or `Alt+click` from any tool): picks the exact pixel colour into primary (right-click or `Shift+click` = secondary).
  Colours have no alpha, so a half-transparent pixel gives its RGB and a fully transparent pixel picks nothing.
- Colour strip in the toolbar (like MS Paint): Color 1 and Color 2, a palette (right-click sets Color 2), and "Edit colors" for any colour or hex code; those are kept in the custom row. `X` swaps, `D` resets.
  Right mouse button draws with the secondary colour.
- Rectangular selection: drag to move, `Ctrl+C/X/V`, `Delete`, `Ctrl+A`, `Enter` drops, `Esc` deselects.
  Pasting an image from another app works too.
- `Ctrl+Z` / `Ctrl+Shift+Z`, `[` and `]` change brush size. `?` or Settings → Keyboard shortcuts shows the cheat sheet.

- Export: PNG, JPEG, WebP, BMP, GIF. JPEG and BMP have no transparency, so they are flattened onto white.

**Pixel** (`P` pencil, `E` eraser, `L` line, `R` rectangle, `O` ellipse, `G` fill, `I` eyedropper): pixel art on a small canvas.
- 32×32 to start; 16, 32, 64, 128 or any size up to 256×256 from the Image menu. Resizing is undoable and keeps the top-left.
- Pixel grid (`H`), zoom and pan as in Raster. Right mouse button draws with the secondary colour.
- Saves a PNG at its real size. Export: PNG, JPEG, WebP, BMP, GIF at 1×, 4×, 8× or 16×, scaled without blurring.

**Vector**: select and move shapes, edit nodes and curve handles, bezier curves, pen, line, rectangle, ellipse, shape builder (union, subtract, intersect, exclude), eraser (click a shape). Saves plain SVG and reopens it as editable shapes.
- Export: SVG as is, or PNG, JPEG, WebP, BMP, GIF at 1×, 2× or 4× size.

**Audio**: tracks on a shared timeline.
- Record (`R`), add a file, or add a saved audio asset (Track menu): each becomes its own track.
- Per track: name, volume, mute, solo, start time. Drag on the waveform to select a range.
- Edit the selected track (Edit menu): trim to selection (`T`), cut selection (`Delete`), normalize.
  Effects in the ribbon: pitch (semitones), speed (%), loudness (dB), then Apply.
  Pitch and speed are independent (SoundTouch). `Space` plays, `Ctrl+Z` undoes.
- Saving mixes all audible tracks into one 16-bit stereo **WAV** (about 10 MB per minute).
- Export the same mix as WAV, Ogg Vorbis, Opus, FLAC or MP3.

**3D**: primitives (Add menu), move/rotate/scale gizmo (`W`/`E`/`R`, the toolbox).
- Properties panel: name, position, rotation (degrees), scale. "Keep scale proportional" is in the ribbon for Scale.
- The colour strip sets the colour of the selection and of new objects.
- `Ctrl+C` / `Ctrl+V` / `Ctrl+D` copy, paste, duplicate. `Delete` removes.
- Lights for previewing only (never exported): ambient, sun and shadows in the View menu; point lights from Add.
- Export: GLB and glTF, plus FBX, OBJ, STL, PLY and Collada.

## Export formats

Every editor has a **File** menu with new, open, save and export. A name is asked for only when saving, and switching modes with unsaved changes offers to save first. Exporting downloads a file and saves nothing to the library.
Work happens in the browser wherever possible; the server is only used for formats the browser cannot write.

| Editor | Made in the browser | Made by the server (tool) |
|---|---|---|
| Raster | PNG, JPEG, WebP | BMP, GIF (ImageMagick) |
| Pixel | PNG, JPEG, WebP | BMP, GIF (ImageMagick) |
| Vector | SVG; PNG, JPEG, WebP (the browser draws the SVG) | BMP, GIF (ImageMagick, from the rendered PNG) |
| Audio | WAV | Ogg Vorbis, FLAC, MP3 (SoX), Opus (`opusenc`) |
| 3D | GLB, glTF | FBX, OBJ, STL, PLY, Collada (Assimp) |

- Formats whose tool is missing on the server are disabled in the menu. `GET /api/convert/capabilities` says which work.
- The server never receives SVG: it only sees pixels the browser already drew, so it never parses vector files.
- Images are read with an explicit type (`png:file`), so ImageMagick never guesses a file's type from its contents.
- MP3 is included because its patents expired in 2017 and the LAME encoder is open source. Opus is output-only on the
  server (Ubuntu's SoX cannot read it), and only from WAV or FLAC input.
- Not offered: AAC/M4A (needs FFmpeg-class tooling), AVIF/HEIC, and raster-to-SVG tracing.
- Tool names can be set with `Converters:AssimpPath`, `Converters:MagickPath`, `Converters:SoxPath`,
  `Converters:OpusencPath` (env: `Converters__MagickPath`, and so on).

## Layout

```
backend/Dsam.Api/
  Program.cs                    web server entry point
  DsamApp.cs                    app setup: DI, JSON options, routes (shared with the desktop app)
  JsonDefaults.cs               enums as camelCase strings
  Models/Asset.cs               Asset record + AssetKind enum
  Models/AssetRules.cs          allowed extensions and MIME types per kind, size limits
  Services/Database.cs          the SQLite database and its tables
  Services/AssetStore.cs        storage: rows with an owner in SQLite, bytes on disk
  Services/DotEnv.cs            reads .env into configuration
  Services/Auth/                login codes, session tokens, users, sending email
  Services/Conversion/          converting files with command-line tools
    ConverterSpecs.cs             every supported format, as data (add formats here)
    ConverterSpec.cs              the types those specs are made of
    ExternalToolConverter.cs      checks a request and runs one conversion
    ToolLocator.cs                finds which tools are installed (probed once)
    ProcessRunner.cs              runs a program: no shell, with a timeout
  Endpoints/AuthEndpoints.cs    /api/auth routes
  Endpoints/AssetEndpoints.cs   /api/assets routes
  Endpoints/ConvertEndpoints.cs /api/convert routes
  Endpoints/UploadRules.cs      upload checks shared by both
  Endpoints/ApiErrors.cs        the { "error": "..." } reply the frontend reads

backend/Dsam.Api.Tests/         xUnit tests for the API

backend/Dsam.Desktop/
  Program.cs                    starts the server and opens the window
  DesktopEndpoints.cs           /api/desktop/download
  LocalGuard.cs                 lets only that window use the server
  Downloads.cs                  writes exports to the Downloads folder

frontend/src/app/
  core/                         no UI
    editor-document.ts            open / save / export / unsaved changes, for every editor
    asset.service.ts              HTTP calls for assets and conversions
    auth.service.ts               who is signed in; reacts to 401
    history.ts, keyboard.ts, menu-state.ts, export-formats.ts   small shared helpers
    layers.ts, png-layers.ts      the layer stack, and how layers are stored in a PNG
    canvas-color.ts, memory.ts    the canvas color preference; memory usage for the status bar
    unsaved.ts, dialog.ts, errors.ts, download.ts, image-export.ts
  shared/                       UI pieces every editor uses
    editor-frame                  library drawer, tool area and status line
    file-menu, menu               the menu bar's menus
    toolbox, shortcut-help        tool column and the ? cheat sheet
    color-bar (+ color.ts)        the colour strip
    layers-panel, canvas-color    the layers panel; the canvas color picker in the View menu
    library, dialog, login, icon, zoom.directive
  raster/   raster-engine.ts (canvas logic), selection.ts, flood-fill.ts, raster-tools.ts, the component
  pixel/    pixel-image.ts (pure: lines, shapes, fill, scaling), pixel-canvas.ts, pixel-tools.ts, the component
  vector/   shape.ts, svg-format.ts, node-editing.ts, path.ts, boolean.ts, vector-tools.ts, the component
  audio/    audio-engine.ts (pure maths: trim, pitch, mix, WAV), playback.ts, recorder.ts, the component
  model/    model-scene.ts (all Three.js logic), model-tools.ts, the component
```

Each component has its `.ts`, `.html` and `.css` files side by side.

## Code conventions

- **Logic outside components.** Geometry, file formats, audio maths and canvas work live in plain `.ts` files
  with no Angular imports, so they can be read and tested on their own (`*.spec.ts` beside them).
  A component only connects that logic to the screen.
- **One job per file.** If a file needs a "and also" to describe it, split it.
- **Tables, not branches.** Tools, shortcuts, menus' formats and converter formats are lists of data
  (`*-tools.ts`, `ConverterSpecs.cs`). Adding one is adding a line.
- **Full-word names** (`selection`, `key`, `drag`); short names only for coordinates and loop indexes.
- **Comments say why**, not what. Every exported function and type has a one-line doc comment.
- Formatting follows `.editorconfig` (`dotnet format` for C#).

### Adding an editor

1. Make `frontend/src/app/<name>/` with the engine (plain `.ts`) and the component.
2. In the component, create `readonly doc = new EditorDocument({...})` with the adapter for your format
   (see `core/editor-document.ts`), and call `doc.markSaved()` once the empty document is ready.
3. Copy the layout of an existing editor: `<app-editor-frame [doc]="doc">`, `<app-file-menu>`, your `<app-menu>`s,
   the ribbon, `<app-toolbox>` and `<app-shortcut-help>`; put the tool and shortcut tables in `<name>-tools.ts`.
4. Add a route with `canDeactivate: [warnUnsaved]` in `app.routes.ts`, and a link in `app.component.html`.
5. Backend: add the kind to `AssetKind` and its file types to `AssetRules`.

### Adding an export format

- **Made in the browser:** add it to the editor's export list and handle it in the adapter's `exportFile`.
- **Made by the server:** add a line to the right spec in `ConverterSpecs.cs` (and a test in
  `ConverterSpecsTests.cs`), then list it in the editor with `server: true`. It is greyed out wherever the tool
  is not installed.

## API

`/api/assets/*` and `/api/auth/me` need the session cookie, guest or signed-in, and answer 401 without it. Another
user's asset id answers 404. The other routes are open.

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/guest` | `{ email }` of the current session, `null` for a guest; sets a guest cookie if there is none |
| POST | `/api/auth/request-code` | JSON `{ email }`; emails a code |
| POST | `/api/auth/verify` | JSON `{ email, code }`; sets the session cookie |
| GET | `/api/auth/me` | `{ email }` of the signed-in user |
| POST | `/api/auth/logout` | clears the cookie |
| GET | `/api/assets?kind=raster` | list, optional filter |
| GET | `/api/assets/usage` | `{ used, limit }` in bytes, for the current user |
| GET | `/api/assets/{id}` | metadata |
| GET | `/api/assets/{id}/file` | raw bytes with correct Content-Type |
| POST | `/api/assets` | multipart: `name`, `kind`, `file` |
| PUT | `/api/assets/{id}` | multipart: `name?`, `file?` (replace bytes / rename) |
| DELETE | `/api/assets/{id}` | |
| GET | `/api/convert/capabilities` | per kind: `available`, working output `formats`, accepted `inputs` |
| POST | `/api/convert/{model\|image\|audio}?to=fbx` | multipart `file`; returns the converted file, saves nothing. Inputs: model `.glb`; image png/jpg/bmp/gif/webp; audio wav/flac/ogg/mp3 |

Limits: 50 MB per file, and 10 MB (guest) or 50 MB (account) per library. Extensions are checked against the asset kind. Conversions time out after 30 s (audio: 120 s)
and at most two run at once. Images over 16000 px per side or 256 MB of memory are refused.

## Known limits

- Audio editing runs in the browser's main thread, so applying pitch/speed to a long clip freezes the page for a moment.
- Raster selection is rectangular only. No opacity yet. Flood fill replaces pixels with the opaque colour (no anti-aliased edge blending).
- FBX export goes through Assimp and was only tested on primitives (no textures or animation).
- GIF export is a single still frame with a 256-colour palette. BMP and JPEG are flattened onto white.
- The 3D editor has no undo yet.

## Next steps (ideas for tweaking)

- More tests: the editor components themselves (today only the pure logic is tested).
- Raster: opacity. Layers: renaming, merging. Vector: resize/rotate handles.
- Audio: fades, reverse, zoom, MP3 export.
- 3D: materials panel, import of OBJ/FBX, saving the light setup.
