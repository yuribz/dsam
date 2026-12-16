# DSAM — Dead Simple Asset Manager

A quick-doodle asset editor with four modes: **Raster**, **Vector**, **Audio**, **3D**.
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

```bash
# terminal 1: API on http://localhost:5078
cd backend/Dsam.Api
dotnet run

# terminal 2: UI on http://localhost:4200 (proxies /api to the API)
cd frontend
npm install
npx ng serve
```

Open http://localhost:4200.

Saved assets live in `backend/Dsam.Api/data/` (`index.json` + `files/`). Delete that folder to start fresh.

## Docker

One image serves the API and the built Angular app on port 8080.

```bash
docker compose up --build          # http://localhost:8080
# or without compose
docker build -t dsam .
docker run -p 8080:8080 -v dsam-data:/data dsam
```

- Image: multi-stage. Node 22 builds Angular (`npm ci`, `ng build`, output `frontend/dist/frontend/browser`), the .NET 10 SDK publishes the API, and the final `aspnet:10.0` image (Ubuntu) holds the publish output, the Angular build in `wwwroot`, and the converters: `assimp-utils`, `imagemagick`, `sox` + `libsox-fmt-all`, `opus-tools`. No Blender or FFmpeg.
- Runs as a non-root user and listens on 8080. Unknown `/api/...` paths return 404; other paths fall back to `index.html`.
- Data: assets live in `/data` (`index.json` + `files/`), a volume (`dsam-data` in the compose file). Set a different location with `Storage__DataPath` (config key `Storage:DataPath`); without it the app uses `backend/Dsam.Api/data/` as before.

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
- Assets are saved in `~/.local/share/dsam` on Linux (`Storage__DataPath` overrides). This is a separate library from the web version's.
- Exports go to your Downloads folder, with a system notification. There is no save dialog.
- The server listens on 127.0.0.1 only, and accepts requests only from the app's own window (a token made at each launch).
- One copy can run at a time.

## What each mode does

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
- `Ctrl+Z` / `Ctrl+Shift+Z`, `[` and `]` change brush size. `?` or the Keys button shows the cheat sheet.

- Export: PNG, JPEG, WebP, BMP, GIF. JPEG and BMP have no transparency, so they are flattened onto white.

**Vector**: select and move shapes, edit nodes and curve handles, bezier curves, pen, line, rectangle, ellipse, shape builder (union, subtract, intersect, exclude), eraser (click a shape). Saves plain SVG and reopens it as editable shapes.
- Export: SVG as is, or PNG, JPEG, WebP, BMP, GIF at 1×, 2× or 4× size.

**Audio**: tracks on a shared timeline.
- Record, add a file, or add a saved audio asset: each becomes its own track.
- Per track: name, volume, mute, solo, start time. Drag on the waveform to select a range.
- Edit the selected track: trim to selection, cut selection, pitch (semitones), speed (%), loudness (dB), normalize.
  Pitch and speed are independent (SoundTouch). `Space` plays, `Ctrl+Z` undoes.
- Saving mixes all audible tracks into one 16-bit stereo **WAV** (about 10 MB per minute).
- Export the same mix as WAV, Ogg Vorbis, Opus, FLAC or MP3.

**3D**: primitives, move/rotate/scale gizmo (`W`/`E`/`R`).
- Properties panel: name, position, rotation (degrees), scale (optionally proportional).
- `Ctrl+C` / `Ctrl+V` / `Ctrl+D` copy, paste, duplicate. `Delete` removes.
- Lights for previewing only (never exported): ambient on/off, sun on/off, shadows, movable point lights.
- Export: GLB and glTF, plus FBX, OBJ, STL, PLY and Collada.

## Export formats

Every editor has a **File** menu with new, open, save and export. A name is asked for only when saving, and switching modes with unsaved changes offers to save first. Exporting downloads a file and saves nothing to the library.
Work happens in the browser wherever possible; the server is only used for formats the browser cannot write.

| Editor | Made in the browser | Made by the server (tool) |
|---|---|---|
| Raster | PNG, JPEG, WebP | BMP, GIF (ImageMagick) |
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
  Models/Asset.cs               Asset record + AssetKind enum
  Models/AssetRules.cs          allowed extensions and MIME types per kind
  Services/AssetStore.cs        storage: in-memory index saved to JSON, bytes on disk
  Services/FileConverter.cs     converter specs (model/image/audio) + the one process runner
  Endpoints/AssetEndpoints.cs   /api/assets routes
  Endpoints/ConvertEndpoints.cs /api/convert routes

backend/Dsam.Desktop/
  Program.cs                    starts the server and opens the window
  LocalGuard.cs                 lets only that window use the server
  Downloads.cs                  writes exports to the Downloads folder

frontend/src/app/
  core/asset.service.ts         all HTTP calls to the API
  core/errors.ts, download.ts   error text from API replies; save-a-blob helper
  shared/editor-frame.component.ts  layout for every editor: library drawer and status line
  shared/library.component.ts       list of saved assets of one kind
  shared/file-menu.component.ts     File menu of every editor (new, open, save, export)
  shared/dialog.component.ts        the app's own pop-ups (no alert / confirm / prompt)
  shared/color.ts, color-bar.component.ts   colour maths and the toolbar colour strip
  raster/   raster-engine.ts (all canvas logic, no Angular) + the editor component
  vector/   pen/line/rect/ellipse as SVG
  audio/    audio-engine.ts (pure functions: trim, pitch, mix, WAV) + the editor component
  model/    model-scene.ts (all Three.js logic) + the editor component
```

The engines (`raster-engine.ts`, `audio-engine.ts`, `model-scene.ts`) hold the logic and know nothing about
Angular components, which keeps the components small and the logic easy to test.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/assets?kind=raster` | list, optional filter |
| GET | `/api/assets/{id}` | metadata |
| GET | `/api/assets/{id}/file` | raw bytes with correct Content-Type |
| POST | `/api/assets` | multipart: `name`, `kind`, `file` |
| PUT | `/api/assets/{id}` | multipart: `name?`, `file?` (replace bytes / rename) |
| DELETE | `/api/assets/{id}` | |
| GET | `/api/convert/capabilities` | per kind: `available`, working output `formats`, accepted `inputs` |
| POST | `/api/convert/{model\|image\|audio}?to=fbx` | multipart `file`; returns the converted file, saves nothing. Inputs: model `.glb`; image png/jpg/bmp/gif/webp; audio wav/flac/ogg/mp3 |

Limits: 50 MB per file. Extensions are checked against the asset kind. Conversions time out after 30 s (audio: 120 s)
and at most two run at once. Images over 16000 px per side or 256 MB of memory are refused.

## Known limits

- Audio editing runs in the browser's main thread, so applying pitch/speed to a long clip freezes the page for a moment.
- Raster selection is rectangular only. No zoom, layers or opacity yet. Flood fill replaces pixels with the opaque colour (no anti-aliased edge blending).
- FBX export goes through Assimp and was only tested on primitives (no textures or animation).
- GIF export is a single still frame with a 256-colour palette. BMP and JPEG are flattened onto white.
- The colour strip is used by the raster and vector editors. 3D still uses the browser's colour picker.

## Next steps (ideas for tweaking)

- Swap `AssetStore` for SQLite + EF Core once the model settles.
- Add tests: xUnit for the API, unit tests for the engines.
- Raster: opacity, layers, zoom. Vector: resize/rotate handles.
- Audio: fades, reverse, zoom, MP3 export.
- 3D: materials panel, import of OBJ/FBX, saving the light setup.
