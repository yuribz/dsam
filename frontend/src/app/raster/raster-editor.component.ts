import { AfterViewInit, Component, ElementRef, HostListener, computed, effect, inject, signal, viewChild } from '@angular/core';
import { AssetService } from '../core/asset.service';
import { EditorDocument } from '../core/editor-document';
import { IMAGE_EXPORTS } from '../core/export-formats';
import { canvasToBlob, exportImage } from '../core/image-export';
import { CanvasColor } from '../core/canvas-color';
import { LayerStack, needsLayerData, sameLayers, singleLayer } from '../core/layers';
import { StoredLayer, embedLayers, extractLayers } from '../core/png-layers';
import { hasCommandKey, isTyping, toolForKey } from '../core/keyboard';
import { MenuState } from '../core/menu-state';
import { UnsavedWork } from '../core/unsaved';
import { CanvasColorComponent } from '../shared/canvas-color.component';
import { ColorBarComponent } from '../shared/color-bar.component';
import { LayersPanelComponent } from '../shared/layers-panel.component';
import { EditorFrameComponent } from '../shared/editor-frame.component';
import { FileMenuComponent } from '../shared/file-menu.component';
import { IconComponent } from '../shared/icon.component';
import { MenuComponent } from '../shared/menu.component';
import { ShortcutHelpComponent } from '../shared/shortcut-help.component';
import { ToolboxComponent } from '../shared/toolbox.component';
import { ZoomDirective } from '../shared/zoom.directive';
import { BrushType, Point, RasterEngine, ShapeMode, ShapeType, Tool } from './raster-engine';
import { BRUSHES, SHAPE_MODES, SHAPES, SHORTCUTS, TOOLS } from './raster-tools';

@Component({
  selector: 'app-raster-editor',
  imports: [
    EditorFrameComponent, ColorBarComponent, FileMenuComponent, MenuComponent, IconComponent, ZoomDirective,
    ToolboxComponent, ShortcutHelpComponent, CanvasColorComponent, LayersPanelComponent,
  ],
  templateUrl: './raster-editor.component.html',
  styleUrl: './raster-editor.component.css',
})
export class RasterEditorComponent implements AfterViewInit, UnsavedWork {
  private api = inject(AssetService);
  private mainRef = viewChild.required<ElementRef<HTMLCanvasElement>>('main');
  private overlayRef = viewChild.required<ElementRef<HTMLCanvasElement>>('overlay');
  private belowRef = viewChild.required<ElementRef<HTMLCanvasElement>>('below');
  private aboveRef = viewChild.required<ElementRef<HTMLCanvasElement>>('above');

  readonly canvasColor = new CanvasColor('raster');
  layers = signal<LayerStack<unknown>>(singleLayer(null));

  readonly tools = TOOLS;
  readonly brushes = BRUSHES;
  readonly shapes = SHAPES;
  readonly shapeModes = SHAPE_MODES;
  readonly shortcuts = SHORTCUTS;

  readonly menus = new MenuState();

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
    // Keep the engine's colours in step with the colour strip.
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
    this.engine = new RasterEngine(
      this.mainRef().nativeElement, this.overlayRef().nativeElement,
      this.belowRef().nativeElement, this.aboveRef().nativeElement,
    );
    this.engine.onChange = () => {
      this.canUndo.set(this.engine.canUndo);
      this.canRedo.set(this.engine.canRedo);
      this.layers.set(this.engine.layers);
    };
    queueMicrotask(() => this.layers.set(this.engine.layers));
    this.engine.primary = this.primary();
    this.engine.secondary = this.secondary();
    this.engine.size = this.size();
    this.doc.markSaved();
    this.engine.onPick = (hex, slot) => {
      (slot === 'primary' ? this.primary : this.secondary).set(hex);
      this.activeColor.set(slot);
      this.picked.set(hex);
    };
  }

  // --- pointer input -------------------------------------------------------

  down(e: PointerEvent) {
    if (this.tool() !== 'eyedropper' && !e.altKey && !this.canDraw()) return;
    this.overlayRef().nativeElement.setPointerCapture(e.pointerId);
    this.engine.pointerDown(this.point(e), { button: e.button, shift: e.shiftKey, alt: e.altKey });
  }

  move(e: PointerEvent) {
    this.engine.pointerMove(this.point(e), { shift: e.shiftKey });
  }

  up(e: PointerEvent) {
    this.engine.pointerUp(this.point(e), { shift: e.shiftKey });
  }

  /** Converts a pointer event to canvas pixels, which differ from CSS pixels when the canvas is zoomed. */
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
  clear() { if (this.canDraw()) this.engine.clear(); }

  // --- layers --------------------------------------------------------------

  selectLayer(id: number) { this.engine.selectLayer(id); }
  addLayer() { this.engine.addLayer(); }
  removeLayer(id: number) { this.engine.removeLayer(id); }
  toggleLayer(id: number) { this.engine.toggleLayer(id); }
  moveLayer(id: number, by: 1 | -1) { this.engine.moveLayer(id, by); }

  /** False (with a message) while the active layer is hidden. */
  private canDraw(): boolean {
    if (this.engine.canDraw) return true;
    this.doc.status.set('This layer is hidden. Show it, or pick another layer, to draw.');
    return false;
  }

  // --- menu bar ------------------------------------------------------------

  hasSelection() { return !!this.engine?.selection; }
  canPaste() { return !!this.engine?.hasClipboard; }

  selectAll() {
    this.setTool('select');
    this.engine.selectAll();
  }

  deselect() { this.engine.deselect(); }
  deleteSelection() { if (this.canDraw()) this.engine.deleteSelection(); }
  copy() { void this.engine.copy(); }
  cut() { if (this.canDraw()) void this.engine.cut(); }

  paste() {
    if (!this.canDraw()) return;
    this.setTool('select');
    this.engine.pasteInternal();
    this.doc.status.set('Pasted: drag to move, Enter to drop');
  }

  resize() {
    this.engine.resize(this.width, this.height);
    this.doc.status.set('Canvas resized (undo history cleared)');
  }

  // --- keyboard + clipboard ------------------------------------------------

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (isTyping(e.target)) return;
    const key = e.key.toLowerCase();

    if (hasCommandKey(e)) {
      switch (key) {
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
          if (this.engine.selection) { e.preventDefault(); this.cut(); }
          break;
        // Ctrl+V is handled by the "paste" event below, so images from other apps work too.
      }
      return;
    }

    // A tool's own key picks it. Pressing it again cycles through the brush types or shapes.
    const tool = toolForKey(this.tools, key);
    if (tool) {
      if (tool.id === 'brush' || tool.id === 'shape') this.cycle(tool.id);
      else this.setTool(tool.id);
      return;
    }

    switch (key) {
      case 'x': this.swapColors(); break;
      case 'd': this.primary.set('#000000'); this.secondary.set('#ffffff'); break;
      case '1': case '2': case '3': case '4': this.setBrush(this.brushes[+key - 1].id); break;
      case '[': this.setSize(this.size() - this.step()); break;
      case ']': this.setSize(this.size() + this.step()); break;
      case 'delete':
      case 'backspace':
        if (this.engine.selection) { e.preventDefault(); this.deleteSelection(); }
        break;
      case 'enter': this.engine.commitFloating(); break;
      case 'escape': this.menus.close(); this.engine.deselect(); break;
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
    if ((file || this.engine.hasClipboard) && !this.canDraw()) return;

    if (file) {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
      this.setTool('select');
      this.engine.pasteCanvas(canvas);
      this.doc.status.set('Pasted image: drag to move, Enter to drop');
    } else if (this.engine.hasClipboard) {
      this.setTool('select');
      this.engine.pasteInternal();
      this.doc.status.set('Pasted: drag to move, Enter to drop');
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

  /** How much the [ and ] keys change the size by: fine steps for small brushes, coarse for big ones. */
  private step() {
    const s = this.size();
    return s < 10 ? 1 : s < 50 ? 5 : 10;
  }

  // --- file: open, save, export ----------------------------------------------

  /** The picture's file life cycle. Its snapshot is every layer's pixels. */
  readonly doc = new EditorDocument<LayerStack<ImageData>>({
    kind: 'raster',
    convertKind: 'image',
    exportFormats: IMAGE_EXPORTS,
    untitledName: 'drawing',
    newLabel: 'New drawing',
    saveFileName: 'asset.png',
    load: blob => this.drawImage(blob),
    encode: () => this.encode(),
    exportFile: format => exportImage(this.api, this.engine.exportCanvas(), format),
    clear: () => {
      this.engine.reset(800, 600);
      this.width = 800;
      this.height = 600;
    },
    snapshot: () => {
      this.engine.commitFloating();
      return this.engine.capture();
    },
    isUnchanged: (saved, now) => sameLayers(saved, now, samePixels),
    isEmpty: () => false, // a blank canvas is still a picture
    memoryUsage: () => this.engine?.memoryUsage() ?? { content: 0, history: 0 },
  });

  /** The picture as a PNG. With more than one layer, the layers are stored inside it. */
  private async encode(): Promise<Blob> {
    const flat = await canvasToBlob(this.engine.exportCanvas(), 'image/png');
    if (!needsLayerData(this.engine.capture())) return flat;
    const layers: StoredLayer[] = await Promise.all(
      this.engine.layerCanvases().map(async ({ name, visible, canvas }) => ({
        name, visible, png: await bytesOf(await canvasToBlob(canvas, 'image/png')),
      })),
    );
    return new Blob([embedLayers(await bytesOf(flat), layers)], { type: 'image/png' });
  }

  hasUnsavedChanges() {
    return this.doc.hasUnsavedChanges();
  }

  save() {
    return this.doc.save();
  }

  /** "Open image…": a file from the computer becomes new, unsaved work. */
  onFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // allow opening the same file twice
    if (!file) return;
    this.drawImage(file).then(
      () => {
        this.doc.startAsNew();
        this.doc.status.set(`Loaded ${file.name}`);
      },
      (err: Error) => this.doc.status.set(err.message),
    );
  }

  /** Replaces the canvas with an image file, with its layers if it was saved with some. */
  private async drawImage(blob: Blob): Promise<void> {
    const stored = extractLayers(await bytesOf(blob));
    try {
      if (stored) {
        const images = await Promise.all(stored.map(l => decode(new Blob([l.png as BlobPart], { type: 'image/png' }))));
        this.engine.loadLayers(stored.map(({ name, visible }, i) => ({ name, visible, image: images[i] })));
      } else {
        this.engine.loadImage(await decode(blob));
      }
    } catch {
      throw new Error('That file could not be read as an image.');
    }
    this.width = this.engine.width;
    this.height = this.engine.height;
  }
}

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

async function decode(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Compares pixels, so undoing back to the saved picture counts as unchanged. */
function samePixels(a: ImageData, b: ImageData): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  const pixelsA = new Uint32Array(a.data.buffer);
  const pixelsB = new Uint32Array(b.data.buffer);
  return pixelsA.every((pixel, i) => pixel === pixelsB[i]);
}
