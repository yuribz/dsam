import { AfterViewInit, Component, OnInit, ElementRef, HostListener, computed, effect, inject, signal, viewChild } from '@angular/core';
import { Asset, AssetService } from '../core/asset.service';
import { downloadBlob, safeFileName } from '../core/download';
import { describeError } from '../core/errors';
import { exportImage } from '../core/image-export';
import { ColorPanelComponent } from '../shared/color-panel.component';
import { EditorFrameComponent } from '../shared/editor-frame.component';
import { ExportMenuComponent, IMAGE_EXPORTS } from '../shared/export-menu.component';
import { IconComponent } from '../shared/icon.component';
import { ZoomDirective } from '../shared/zoom.directive';
import { BrushType, Point, RasterEngine, ShapeMode, ShapeType, Tool } from './raster-engine';

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

@Component({
  selector: 'app-raster-editor',
  imports: [EditorFrameComponent, ColorPanelComponent, ExportMenuComponent, IconComponent, ZoomDirective],
  template: `
    <app-editor-frame
      [kind]="'raster'"
      [current]="current()"
      [status]="status()"
      (save)="save($event)"
      (nameChange)="docName.set($event)"
      (newDoc)="newDoc()"
      (open)="openAsset($event)"
      (deleted)="onDeleted($event)">

      <app-export-menu bar [formats]="exportFormats" [serverFormats]="serverFormats()" (exportAs)="exportAs($event)" />

      <div tools class="topstack">
        <div class="menubar">
          <div class="menus">
            @if (openMenu()) {
              <div class="menu-backdrop" (click)="closeMenu()"></div>
            }
            @for (m of menus; track m) {
              <div class="menu-wrap">
                <button [class.on]="openMenu() === m" [attr.aria-expanded]="openMenu() === m" (click)="toggleMenu(m)">{{ m }}</button>
                @if (openMenu() === m) {
                  <div class="menu-pop" role="menu">
                    @switch (m) {
                      @case ('File') {
                        <label class="menu-item">Open image…
                          <input type="file" accept="image/png,image/jpeg,image/webp" hidden (change)="onFile($event); closeMenu()" />
                        </label>
                        <button class="menu-item" (click)="newDoc(); closeMenu()">New drawing</button>
                      }
                      @case ('Image') {
                        <div class="menu-item">Canvas
                          <input type="number" [value]="width" (change)="width = +$any($event.target).value" min="1" max="4096" /> ×
                          <input type="number" [value]="height" (change)="height = +$any($event.target).value" min="1" max="4096" />
                        </div>
                        <button class="menu-item" (click)="resize(); closeMenu()">Resize canvas</button>
                        <button class="menu-item" (click)="clear(); closeMenu()">Clear canvas</button>
                      }
                      @case ('Selection') {
                        <button class="menu-item" (click)="selectAll(); closeMenu()">Select all <kbd>Ctrl+A</kbd></button>
                        <button class="menu-item" [disabled]="!hasSelection()" (click)="deselect(); closeMenu()">Deselect <kbd>Esc</kbd></button>
                        <button class="menu-item" [disabled]="!hasSelection()" (click)="copy(); closeMenu()">Copy <kbd>Ctrl+C</kbd></button>
                        <button class="menu-item" [disabled]="!hasSelection()" (click)="cut(); closeMenu()">Cut <kbd>Ctrl+X</kbd></button>
                        <button class="menu-item" [disabled]="!canPaste()" (click)="paste(); closeMenu()">Paste <kbd>Ctrl+V</kbd></button>
                        <button class="menu-item" [disabled]="!hasSelection()" (click)="deleteSelection(); closeMenu()">Delete selection <kbd>Del</kbd></button>
                      }
                      @case ('Settings') {
                        <button class="menu-item" (click)="showHelp.set(!showHelp()); closeMenu()">Keyboard shortcuts <kbd>?</kbd></button>
                      }
                    }
                  </div>
                }
              </div>
            }
          </div>
          <span class="grow"></span>
          <button class="ghost zoom-level" (click)="zoom.reset()" title="Wheel zooms; middle-drag or Space+drag pans. Click for 100%.">{{ zoom.percent() }}%</button>
          <button class="icon-btn" (click)="undo()" [disabled]="!canUndo()" title="Undo (Ctrl+Z)" aria-label="Undo">
            <app-icon name="undo" />
          </button>
          <button class="icon-btn" (click)="redo()" [disabled]="!canRedo()" title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
            <app-icon name="redo" />
          </button>
        </div>

        <div class="props" aria-label="Tool properties">
          <span class="props-title">{{ toolLabel() }}</span>

          @if (tool() === 'brush') {
            <div class="opts-group">
              @for (b of brushes; track b.id) {
                <button [class.on]="brush() === b.id" [title]="b.label + ' (' + b.key + ')'" (click)="setBrush(b.id)">
                  {{ b.label }}
                </button>
              }
            </div>
          }

          @if (tool() === 'shape') {
            <div class="opts-group">
              @for (s of shapes; track s.id) {
                <button [class.on]="shape() === s.id" (click)="setShape(s.id)">{{ s.label }}</button>
              }
            </div>
            <div class="opts-group">
              @for (m of shapeModes; track m.id) {
                <button [class.on]="shapeMode() === m.id" (click)="setShapeMode(m.id)">{{ m.label }}</button>
              }
            </div>
          }

          @if (tool() === 'fill') {
            <label class="opts-row">Tolerance
              <input type="range" min="0" max="64" [value]="tolerance()" (input)="setTolerance(+$any($event.target).value)" />
              <span class="val">{{ tolerance() }}</span>
            </label>
          }

          <label class="opts-row">Size
            <input type="range" min="1" max="200" [value]="size()" (input)="setSize(+$any($event.target).value)" />
            <span class="val">{{ size() }}</span>
          </label>

          @if (picked()) {
            <span class="picked" title="Last picked colour">
              <span class="swatch" [style.background]="picked()"></span>{{ picked() }}
            </span>
          }
        </div>
      </div>

      <div class="fill ws">
        <nav class="toolbox" aria-label="Tools">
          @for (t of tools; track t.id) {
            <button class="icon-btn" [class.on]="tool() === t.id" [title]="t.label + ' (' + t.key + ')'"
                    [attr.aria-label]="t.label" (click)="setTool(t.id)">
              <app-icon [name]="t.id" />
            </button>
          }
        </nav>

        <div class="scroller" appZoom #zoom="appZoom">
          <div class="canvas-wrap checker">
            <canvas #main width="800" height="600"></canvas>
            <canvas
              #overlay
              class="overlay"
              width="800"
              height="600"
              [style.cursor]="tool() === 'select' ? 'cell' : 'crosshair'"
              (pointerdown)="down($event)"
              (pointermove)="move($event)"
              (pointerup)="up($event)"
              (pointercancel)="up($event)"
              (contextmenu)="$event.preventDefault()"></canvas>
          </div>
        </div>

        <app-color-panel [(primary)]="primary" [(secondary)]="secondary" [(active)]="activeColor" [bottom]="16" />

        @if (showHelp()) {
          <div class="help">
            <strong>Shortcuts</strong>
            <dl>
              <dt>B</dt><dd>Brush (press again to cycle types, or 1–4)</dd>
              <dt>P</dt><dd>Pencil</dd>
              <dt>E</dt><dd>Eraser</dd>
              <dt>U</dt><dd>Shapes (press again to cycle)</dd>
              <dt>G</dt><dd>Fill bucket (left primary, right secondary; tolerance slider)</dd>
              <dt>I</dt><dd>Eyedropper (right-click or Shift+click for secondary)</dd>
              <dt>Alt+click</dt><dd>Eyedropper from any tool</dd>
              <dt>M</dt><dd>Select</dd>
              <dt>X</dt><dd>Swap colors</dd>
              <dt>D</dt><dd>Default colors</dd>
              <dt>[ &nbsp;]</dt><dd>Smaller / larger</dd>
              <dt>Shift</dt><dd>Constrain shapes</dd>
              <dt>Right-click</dt><dd>Draw with secondary color</dd>
              <dt>Ctrl+Z / Ctrl+Shift+Z</dt><dd>Undo / redo</dd>
              <dt>Ctrl+A</dt><dd>Select all</dd>
              <dt>Ctrl+C / X / V</dt><dd>Copy / cut / paste</dd>
              <dt>Wheel</dt><dd>Zoom at the cursor</dd>
              <dt>Middle / Space+drag</dt><dd>Pan</dd>
              <dt>Delete</dt><dd>Clear selection</dd>
              <dt>Enter / Esc</dt><dd>Drop / deselect</dd>
            </dl>
          </div>
        }
      </div>
    </app-editor-frame>
  `,
})
export class RasterEditorComponent implements AfterViewInit, OnInit {
  private api = inject(AssetService);
  private mainRef = viewChild.required<ElementRef<HTMLCanvasElement>>('main');
  private overlayRef = viewChild.required<ElementRef<HTMLCanvasElement>>('overlay');

  current = signal<Asset | null>(null);
  status = signal('');

  readonly tools: { id: Tool; label: string; key: string }[] = [
    { id: 'brush', label: 'Brush', key: 'B' },
    { id: 'pencil', label: 'Pencil', key: 'P' },
    { id: 'eraser', label: 'Eraser', key: 'E' },
    { id: 'shape', label: 'Shapes', key: 'U' },
    { id: 'fill', label: 'Fill', key: 'G' },
    { id: 'eyedropper', label: 'Picker', key: 'I' },
    { id: 'select', label: 'Select', key: 'M' },
  ];
  readonly brushes: { id: BrushType; label: string; key: string }[] = [
    { id: 'round', label: 'Round', key: '1' },
    { id: 'soft', label: 'Soft', key: '2' },
    { id: 'spray', label: 'Spray', key: '3' },
    { id: 'marker', label: 'Marker', key: '4' },
  ];
  readonly shapes: { id: ShapeType; label: string }[] = [
    { id: 'line', label: 'Line' },
    { id: 'rect', label: 'Rectangle' },
    { id: 'ellipse', label: 'Ellipse' },
  ];
  readonly shapeModes: { id: ShapeMode; label: string }[] = [
    { id: 'outline', label: 'Outline' },
    { id: 'fill', label: 'Fill' },
    { id: 'both', label: 'Both' },
  ];

  readonly menus = ['File', 'Image', 'Selection', 'Settings'] as const;
  /** The open menu in the menu bar, if any. */
  openMenu = signal<string | null>(null);

  tool = signal<Tool>('brush');
  readonly toolLabel = computed(() => this.tools.find(t => t.id === this.tool())?.label ?? '');
  brush = signal<BrushType>('round');
  shape = signal<ShapeType>('rect');
  shapeMode = signal<ShapeMode>('outline');
  size = signal(8);
  tolerance = signal(0);
  picked = signal('');
  primary = signal('#1d2330');
  secondary = signal('#ffffff');
  activeColor = signal<'primary' | 'secondary'>('primary');

  canUndo = signal(false);
  canRedo = signal(false);
  showHelp = signal(false);

  width = 800;
  height = 600;

  private engine!: RasterEngine;

  constructor() {
    // Keep the engine's colours in step with the colour panel.
    effect(() => {
      const p = this.primary();
      const s = this.secondary();
      if (this.engine) {
        this.engine.primary = p;
        this.engine.secondary = s;
      }
    });
  }

  ngAfterViewInit() {
    this.engine = new RasterEngine(this.mainRef().nativeElement, this.overlayRef().nativeElement);
    this.engine.onChange = () => {
      this.canUndo.set(this.engine.canUndo);
      this.canRedo.set(this.engine.canRedo);
    };
    this.engine.primary = this.primary();
    this.engine.secondary = this.secondary();
    this.engine.size = this.size();
    this.engine.onPick = (hex, slot) => {
      (slot === 'primary' ? this.primary : this.secondary).set(hex);
      this.activeColor.set(slot);
      this.picked.set(hex);
    };
  }

  // --- pointer input -------------------------------------------------------

  down(e: PointerEvent) {
    this.overlayRef().nativeElement.setPointerCapture(e.pointerId);
    this.engine.pointerDown(this.point(e), { button: e.button, shift: e.shiftKey, alt: e.altKey });
  }

  move(e: PointerEvent) {
    this.engine.pointerMove(this.point(e), { shift: e.shiftKey });
  }

  up(e: PointerEvent) {
    this.engine.pointerUp(this.point(e), { shift: e.shiftKey });
  }

  private point(e: PointerEvent): Point {
    const canvas = this.overlayRef().nativeElement;
    const r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (canvas.width / r.width),
      y: (e.clientY - r.top) * (canvas.height / r.height),
    };
  }

  // --- tool state ----------------------------------------------------------

  setTool(t: Tool) {
    this.tool.set(t);
    this.engine.setTool(t);
  }

  setBrush(b: BrushType) {
    this.brush.set(b);
    this.engine.brush = b;
    this.setTool('brush');
  }

  setShape(s: ShapeType) {
    this.shape.set(s);
    this.engine.shape = s;
  }

  setShapeMode(m: ShapeMode) {
    this.shapeMode.set(m);
    this.engine.shapeMode = m;
  }

  setSize(n: number) {
    const size = Math.max(1, Math.min(200, Math.round(n)));
    this.size.set(size);
    this.engine.size = size;
  }

  setTolerance(n: number) {
    const t = Math.max(0, Math.min(64, Math.round(n)));
    this.tolerance.set(t);
    this.engine.tolerance = t;
  }

  undo() { this.engine.undo(); }
  redo() { this.engine.redo(); }
  clear() { this.engine.clear(); }

  // --- menu bar ------------------------------------------------------------

  toggleMenu(name: string) {
    this.openMenu.set(this.openMenu() === name ? null : name);
  }

  closeMenu() {
    this.openMenu.set(null);
  }

  hasSelection() { return !!this.engine?.selection; }
  canPaste() { return !!this.engine?.hasClipboard; }

  selectAll() {
    this.setTool('select');
    this.engine.selectAll();
  }

  deselect() { this.engine.deselect(); }
  deleteSelection() { this.engine.deleteSelection(); }
  copy() { void this.engine.copy(); }
  cut() { void this.engine.cut(); }

  paste() {
    this.setTool('select');
    this.engine.pasteInternal();
    this.status.set('Pasted: drag to move, Enter to drop');
  }

  resize() {
    this.engine.resize(this.width, this.height);
    this.status.set('Canvas resized (undo history cleared)');
  }

  // --- keyboard + clipboard ------------------------------------------------

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (isTyping(e.target)) return;
    const k = e.key.toLowerCase();

    if (e.ctrlKey || e.metaKey) {
      switch (k) {
        case 'z':
          e.preventDefault();
          if (e.shiftKey) this.redo(); else this.undo();
          break;
        case 'y':
          e.preventDefault();
          this.redo();
          break;
        case 'a':
          e.preventDefault();
          this.setTool('select');
          this.engine.selectAll();
          break;
        case 'c':
          if (this.engine.selection) { e.preventDefault(); void this.engine.copy(); }
          break;
        case 'x':
          if (this.engine.selection) { e.preventDefault(); void this.engine.cut(); }
          break;
        // Ctrl+V is handled by the "paste" event below, so images from other apps work too.
      }
      return;
    }

    switch (k) {
      case 'b': this.cycle('brush'); break;
      case 'p': this.setTool('pencil'); break;
      case 'e': this.setTool('eraser'); break;
      case 'u': this.cycle('shape'); break;
      case 'm': this.setTool('select'); break;
      case 'g': this.setTool('fill'); break;
      case 'i': this.setTool('eyedropper'); break;
      case 'x': this.swapColors(); break;
      case 'd': this.primary.set('#000000'); this.secondary.set('#ffffff'); break;
      case '1': case '2': case '3': case '4': this.setBrush(this.brushes[+k - 1].id); break;
      case '[': this.setSize(this.size() - this.step()); break;
      case ']': this.setSize(this.size() + this.step()); break;
      case 'delete':
      case 'backspace':
        if (this.engine.selection) { e.preventDefault(); this.engine.deleteSelection(); }
        break;
      case 'enter': this.engine.commitFloating(); break;
      case 'escape': this.engine.deselect(); break;
      case '?': this.showHelp.set(!this.showHelp()); break;
    }
  }

  @HostListener('document:paste', ['$event'])
  async onPaste(e: ClipboardEvent) {
    if (isTyping(e.target)) return;

    // An image from another app wins; otherwise use the editor's own clipboard.
    const item = Array.from(e.clipboardData?.items ?? []).find(i => i.type.startsWith('image/'));
    const file = item?.getAsFile();
    e.preventDefault();

    if (file) {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
      this.setTool('select');
      this.engine.pasteCanvas(canvas);
      this.status.set('Pasted image: drag to move, Enter to drop');
    } else if (this.engine.hasClipboard) {
      this.setTool('select');
      this.engine.pasteInternal();
      this.status.set('Pasted: drag to move, Enter to drop');
    }
  }

  /** Pressing a tool's key again cycles through its variants (like Photoshop). */
  private cycle(tool: 'brush' | 'shape') {
    if (this.tool() !== tool) return this.setTool(tool);
    if (tool === 'brush') {
      const i = this.brushes.findIndex(b => b.id === this.brush());
      this.setBrush(this.brushes[(i + 1) % this.brushes.length].id);
    } else {
      const i = this.shapes.findIndex(s => s.id === this.shape());
      this.setShape(this.shapes[(i + 1) % this.shapes.length].id);
    }
  }

  private swapColors() {
    const p = this.primary();
    this.primary.set(this.secondary());
    this.secondary.set(p);
  }

  private step() {
    const s = this.size();
    return s < 10 ? 1 : s < 50 ? 5 : 10;
  }

  // --- load / save ---------------------------------------------------------

  onFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // allow opening the same file twice
    if (file) void this.drawBlob(file, file.name);
  }

  openAsset(asset: Asset) {
    this.api.download(asset).subscribe({
      next: async blob => {
        await this.drawBlob(blob, asset.name);
        this.current.set(asset);
        this.status.set(`Opened “${asset.name}”`);
      },
      error: async err => this.status.set(`Open failed: ${await describeError(err)}`),
    });
  }

  private async drawBlob(blob: Blob, label: string) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      this.engine.loadImage(img);
      this.width = this.engine.width;
      this.height = this.engine.height;
      this.status.set(`Loaded ${label}`);
    } catch {
      this.status.set('That file could not be read as an image.');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // --- export ----------------------------------------------------------------

  readonly exportFormats = IMAGE_EXPORTS;
  docName = signal('');
  serverFormats = signal<string[] | null>(null);

  ngOnInit() {
    this.api.converters().subscribe({
      next: c => this.serverFormats.set(c.image?.formats ?? []),
      error: () => this.serverFormats.set([]),
    });
  }

  async exportAs(format: string) {
    const base = safeFileName(this.docName() || this.current()?.name || 'drawing');
    try {
      this.status.set(`Exporting ${format.toUpperCase()}…`);
      downloadBlob(await exportImage(this.api, this.engine.exportCanvas(), format), `${base}.${format}`);
      this.status.set(`Exported ${base}.${format}`);
    } catch (err) {
      this.status.set(`Export failed: ${await describeError(err)}`);
    }
  }

  async save(name: string) {
    try {
      const blob = await this.engine.toBlob();
      this.api.save({ id: this.current()?.id, kind: 'raster', name, blob, filename: 'asset.png' }).subscribe({
        next: asset => {
          this.current.set(asset);
          this.status.set(`Saved “${asset.name}”`);
        },
        error: async err => this.status.set(`Save failed: ${await describeError(err)}`),
      });
    } catch (err) {
      this.status.set((err as Error).message);
    }
  }

  newDoc() {
    this.current.set(null);
    this.engine.reset(800, 600);
    this.width = 800;
    this.height = 600;
    this.status.set('New drawing');
  }

  onDeleted(id: string) {
    if (this.current()?.id === id) this.current.set(null);
    this.status.set('Deleted');
  }
}
