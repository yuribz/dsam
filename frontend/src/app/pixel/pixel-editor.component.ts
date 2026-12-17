import { AfterViewInit, Component, ElementRef, HostListener, computed, effect, inject, signal, viewChild } from '@angular/core';
import { AssetService } from '../core/asset.service';
import { EditorDocument } from '../core/editor-document';
import { UndoHistory } from '../core/history';
import { CanvasColor } from '../core/canvas-color';
import {
  LayerStack, activeLayer, addLayer, makeLayer, moveLayer, needsLayerData, removeLayer, sameLayers, singleLayer, stackOf,
  toggleLayer, withContent,
} from '../core/layers';
import { measure } from '../core/memory';
import { embedLayers, extractLayers } from '../core/png-layers';
import { exportImage } from '../core/image-export';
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
import {
  Cell, MAX_SIDE, PixelImage, blankImage, colorAt, ellipseCells, floodCells, flattened, lineCells, paint, rectCells, resized,
  sameImage, scaled,
} from './pixel-image';
import { decodeImage, toCanvas } from './pixel-canvas';
import { EXPORTS, EXPORT_SCALES, PixelTool, SHORTCUTS, SIZE_PRESETS, TOOLS } from './pixel-tools';

/** A drag in progress: from pointer down to pointer up is one undo step. */
interface Stroke {
  before: PixelImage;
  tool: PixelTool;
  color: string | null;
  start: Cell;
  last: Cell;
}

const DEFAULT_SIZE = 32;
/** The longest side of the canvas on screen at 100% zoom, in CSS pixels. */
const DISPLAY_SIDE = 512;

@Component({
  selector: 'app-pixel-editor',
  imports: [
    EditorFrameComponent, ColorBarComponent, FileMenuComponent, MenuComponent, IconComponent, ZoomDirective,
    ToolboxComponent, ShortcutHelpComponent, CanvasColorComponent, LayersPanelComponent,
  ],
  templateUrl: './pixel-editor.component.html',
  styleUrl: './pixel-editor.component.css',
})
export class PixelEditorComponent implements AfterViewInit, UnsavedWork {
  private api = inject(AssetService);
  private canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  readonly tools = TOOLS;
  readonly shortcuts = SHORTCUTS;
  readonly sizePresets = SIZE_PRESETS;
  readonly exportScales = EXPORT_SCALES;
  readonly maxSide = MAX_SIDE;

  readonly menus = new MenuState();
  readonly history = new UndoHistory<LayerStack<PixelImage>>();
  readonly canvasColor = new CanvasColor('pixel');

  tool = signal<PixelTool>('pencil');
  readonly toolLabel = computed(() => this.tools.find(t => t.id === this.tool())?.label ?? '');
  filled = signal(false);
  grid = signal(true);
  primary = signal('#1d2330');
  secondary = signal('#ffffff');
  activeColor = signal<'primary' | 'secondary'>('primary');
  showHelp = signal(false);
  scale = signal(8);

  /** The artwork. Never modified in place: every change sets a new stack. All layers are the same size. */
  stack = signal(singleLayer(blankImage(DEFAULT_SIZE, DEFAULT_SIZE)));
  /** The layer being drawn on. */
  readonly image = computed(() => activeLayer(this.stack()).content);
  /** The artwork as it looks: the visible layers flattened. */
  readonly picture = computed(() => {
    const visible = this.stack().layers.filter(l => l.visible).map(l => l.content);
    return flattened(visible, this.image().width, this.image().height);
  });
  hover = signal<Cell | null>(null);
  /** Screen size of one art pixel at 100% zoom. */
  readonly cellSize = computed(() => Math.max(1, Math.floor(DISPLAY_SIDE / Math.max(this.image().width, this.image().height))));

  /** What the Image menu's custom size fields hold. */
  width = DEFAULT_SIZE;
  height = DEFAULT_SIZE;

  private stroke: Stroke | null = null;

  constructor() {
    effect(() => {
      toCanvas(this.picture(), this.canvasRef().nativeElement);
    });
  }

  ngAfterViewInit() {
    this.doc.markSaved();
  }

  // --- pointer input -------------------------------------------------------

  down(e: PointerEvent) {
    if (this.stroke || (e.button !== 0 && e.button !== 2)) return;
    const cell = this.cellAt(e);
    const slot = e.button === 2 ? 'secondary' : 'primary';
    if (this.tool() === 'eyedropper' || e.altKey) return this.pick(cell, slot);
    if (!this.canDraw()) return;

    const color = this.tool() === 'eraser' ? null : this[slot]();
    const before = this.image();
    if (this.tool() === 'fill') {
      this.change(paint(before, floodCells(before, cell), color));
      return;
    }

    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.stroke = { before, tool: this.tool(), color, start: cell, last: cell };
    this.paintLayer(paint(before, [cell], color));
  }

  move(e: PointerEvent) {
    const cell = this.cellAt(e);
    const { width, height } = this.image();
    this.hover.set(cell.x >= 0 && cell.y >= 0 && cell.x < width && cell.y < height ? cell : null);

    const stroke = this.stroke;
    if (!stroke || (cell.x === stroke.last.x && cell.y === stroke.last.y)) return;
    const { before, color, start } = stroke;
    switch (stroke.tool) {
      // Freehand tools add to what is there; shapes are redrawn from the start of the drag.
      case 'pencil':
      case 'eraser': this.paintLayer(paint(this.image(), lineCells(stroke.last, cell), color)); break;
      case 'line': this.paintLayer(paint(before, lineCells(start, cell), color)); break;
      case 'rect': this.paintLayer(paint(before, rectCells(start, cell, this.filled()), color)); break;
      case 'ellipse': this.paintLayer(paint(before, ellipseCells(start, cell, this.filled()), color)); break;
    }
    stroke.last = cell;
  }

  up() {
    const stroke = this.stroke;
    if (!stroke) return;
    this.stroke = null;
    if (!sameImage(stroke.before, this.image())) this.history.record(withContent(this.stack(), stroke.before));
  }

  private paintLayer(image: PixelImage) {
    this.stack.set(withContent(this.stack(), image));
  }

  /** False (with a message) while the active layer is hidden. */
  private canDraw(): boolean {
    if (activeLayer(this.stack()).visible) return true;
    this.doc.status.set('This layer is hidden. Show it, or pick another layer, to draw.');
    return false;
  }

  private cellAt(e: PointerEvent): Cell {
    const box = this.canvasRef().nativeElement.getBoundingClientRect();
    const { width, height } = this.image();
    return {
      x: Math.floor((e.clientX - box.left) * (width / box.width)),
      y: Math.floor((e.clientY - box.top) * (height / box.height)),
    };
  }

  private pick(cell: Cell, slot: 'primary' | 'secondary') {
    const color = colorAt(this.picture(), cell);
    if (!color) return;
    this[slot].set(color);
    this.activeColor.set(slot);
  }

  // --- editing -------------------------------------------------------------

  /** Replaces the active layer's pixels as one undoable step. */
  private change(next: PixelImage) {
    if (sameImage(this.image(), next)) return;
    this.restack(withContent(this.stack(), next));
  }

  /** Replaces the layers as one undoable step. */
  private restack(next: LayerStack<PixelImage>) {
    this.up();
    if (next === this.stack()) return;
    this.history.record(this.stack());
    this.show(next);
  }

  private show(stack: LayerStack<PixelImage>) {
    this.stack.set(stack);
    this.width = this.image().width;
    this.height = this.image().height;
  }

  undo() {
    if (this.stroke) return;
    const previous = this.history.undo(this.stack());
    if (previous) this.show(previous);
  }

  redo() {
    if (this.stroke) return;
    const next = this.history.redo(this.stack());
    if (next) this.show(next);
  }

  /** Resizes every layer. */
  resize(width: number, height: number) {
    const clamp = (n: number) => Math.max(1, Math.min(MAX_SIDE, Math.round(n) || 1));
    const [w, h] = [clamp(width), clamp(height)];
    if (w !== this.image().width || h !== this.image().height) {
      const stack = this.stack();
      this.restack({ ...stack, layers: stack.layers.map(l => ({ ...l, content: resized(l.content, w, h) })) });
    }
    this.width = w;
    this.height = h;
  }

  /** Erases the active layer. */
  clear() {
    if (this.canDraw()) this.change(blankImage(this.image().width, this.image().height));
  }

  // --- layers --------------------------------------------------------------

  selectLayer(id: number) {
    this.up();
    this.stack.update(stack => ({ ...stack, activeId: id }));
  }

  addLayer() {
    this.restack(addLayer(this.stack(), blankImage(this.image().width, this.image().height)));
  }

  removeLayer(id: number) {
    this.restack(removeLayer(this.stack(), id));
  }

  toggleLayer(id: number) {
    this.restack(toggleLayer(this.stack(), id));
  }

  moveLayer(id: number, by: 1 | -1) {
    this.restack(moveLayer(this.stack(), id, by));
  }

  // --- keyboard ------------------------------------------------------------

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (isTyping(e.target)) return;
    const key = e.key.toLowerCase();

    if (hasCommandKey(e)) {
      if (key === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); }
      else if (key === 'y') { e.preventDefault(); this.redo(); }
      return;
    }

    const tool = toolForKey(this.tools, key);
    if (tool) return this.tool.set(tool.id);

    switch (key) {
      case 'h': this.grid.set(!this.grid()); break;
      case 'x': {
        const primary = this.primary();
        this.primary.set(this.secondary());
        this.secondary.set(primary);
        break;
      }
      case 'd': this.primary.set('#000000'); this.secondary.set('#ffffff'); break;
      case 'escape': this.menus.close(); break;
      case '?': this.showHelp.set(!this.showHelp()); break;
    }
  }

  // --- file: open, save, export ----------------------------------------------

  /** The artwork's file life cycle. Saved as a PNG at its real size; only exports are scaled up. */
  readonly doc = new EditorDocument<LayerStack<PixelImage>>({
    kind: 'pixel',
    convertKind: 'image',
    exportFormats: EXPORTS,
    untitledName: 'pixel-art',
    newLabel: 'New pixel art',
    saveFileName: 'asset.png',
    load: blob => this.load(blob),
    encode: () => this.encode(),
    exportFile: format => exportImage(this.api, toCanvas(scaled(this.picture(), this.scale())), format),
    clear: () => {
      this.stroke = null;
      this.show(singleLayer(blankImage(this.image().width, this.image().height)));
      this.history.clear();
    },
    finishPendingWork: () => this.up(),
    hasPendingWork: () => this.stroke !== null && !sameImage(this.stroke.before, this.image()),
    snapshot: () => this.stack(),
    isUnchanged: (saved, now) => sameLayers(saved, now, sameImage),
    isEmpty: () => this.stack().layers.every(layer => layer.content.data.every(byte => byte === 0)),
    memoryUsage: () => measure(
      this.stack().layers.map(l => l.content.data),
      this.history.entries().flatMap(stack => stack.layers.map(l => l.content.data)),
      data => data.byteLength,
    ),
  });

  /** The artwork as a PNG at its real size. With more than one layer, the layers are stored inside it. */
  private async encode(): Promise<Blob> {
    const png = (image: PixelImage) => exportImage(this.api, toCanvas(image), 'png');
    const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
    const stack = this.stack();
    const flat = await png(this.picture());
    if (!needsLayerData(stack)) return flat;
    const layers = await Promise.all(stack.layers.map(async ({ name, visible, content }) => ({
      name, visible, png: await bytes(await png(content)),
    })));
    return new Blob([embedLayers(await bytes(flat), layers)], { type: 'image/png' });
  }

  hasUnsavedChanges() {
    return this.doc.hasUnsavedChanges();
  }

  save() {
    return this.doc.save();
  }

  /** "Open image…": a small image from the computer becomes new, unsaved work. */
  onFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // allow opening the same file twice
    if (!file) return;
    this.load(file).then(
      () => {
        this.doc.startAsNew();
        this.doc.status.set(`Loaded ${file.name}`);
      },
      (err: Error) => this.doc.status.set(err.message),
    );
  }

  private async load(blob: Blob) {
    let stack = singleLayer(await decodeImage(blob));
    const stored = extractLayers(new Uint8Array(await blob.arrayBuffer()));
    if (stored) {
      const images = await Promise.all(stored.map(l => decodeImage(new Blob([l.png as BlobPart], { type: 'image/png' }))));
      const { width, height } = activeLayer(stack).content;
      // Layers of another size than the picture can't be ours: keep the flat picture.
      if (images.every(image => image.width === width && image.height === height)) {
        stack = stackOf(stored.map(({ name, visible }, i) => makeLayer(name, images[i], visible)));
      }
    }
    this.stroke = null;
    this.show(stack);
    this.history.clear();
  }
}
