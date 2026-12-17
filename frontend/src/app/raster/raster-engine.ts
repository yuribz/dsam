import { hexToRgb, rgbToHex } from '../shared/color';
import {
  LayerStack, activeLayer, addLayer, moveLayer, removeLayer, singleLayer, stackOf, makeLayer, toggleLayer,
} from '../core/layers';
import type { MemoryUsage } from '../core/memory';
import { floodFill } from './flood-fill';
import { Selection } from './selection';

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

export type Tool = 'brush' | 'pencil' | 'eraser' | 'shape' | 'select' | 'eyedropper' | 'fill';
export type BrushType = 'round' | 'soft' | 'spray' | 'marker';
export type ShapeType = 'line' | 'rect' | 'ellipse';
export type ShapeMode = 'outline' | 'fill' | 'both';

const TAU = Math.PI * 2;
const MAX_HISTORY_BYTES = 200_000_000;

/** One undoable change: pixels of one layer, a layer shown or hidden, or layers added, removed or reordered. */
type Step =
  | { type: 'pixels'; layerId: number; image: ImageData }
  | { type: 'visibility'; layerId: number }
  | { type: 'layers'; stack: LayerStack<ImageData> };

/** What the pointer is doing between pointerDown and pointerUp. */
type Gesture = 'none' | 'stroke' | 'shape' | 'select';

/**
 * All the canvas logic for the raster editor, with no Angular in it.
 *
 * Four stacked canvases, bottom to top:
 *  - `below`   the visible layers under the active one, flattened
 *  - `main`    the active layer: every tool draws here
 *  - `above`   the visible layers over the active one, flattened
 *  - `overlay` temporary things: shape previews, the selection outline, and a
 *              selection that is being moved ("floating")
 *
 * Selections, the floating layer and the clipboard live in `Selection` (selection.ts).
 * This class delegates to it for every select-tool gesture.
 */
export class RasterEngine {
  tool: Tool = 'brush';
  brush: BrushType = 'round';
  shape: ShapeType = 'rect';
  shapeMode: ShapeMode = 'outline';
  size = 8;
  primary = '#1d2330';
  secondary = '#ffffff';
  /** Bucket fill: how far each channel (0-255) may differ from the clicked pixel and still be filled. */
  tolerance = 0;

  /** Called when undo/redo/selection state changes, so the UI can refresh. */
  onChange: () => void = () => {};
  /** Called when the eyedropper picked a colour (hex, no alpha) for the given slot. */
  onPick: (hex: string, slot: 'primary' | 'secondary') => void = () => {};

  private readonly mainCtx: CanvasRenderingContext2D;
  private readonly overlayCtx: CanvasRenderingContext2D;
  private readonly selectionState: Selection;

  /** The layers. The active layer's pixels live in `main`; its own canvas is stale until it is deselected. */
  private stack!: LayerStack<HTMLCanvasElement>;
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];

  private gesture: Gesture = 'none';
  private start: Point = { x: 0, y: 0 };
  private last: Point = { x: 0, y: 0 };
  private useSecondary = false;
  private spacingLeft = 0;
  private sprayTimer: number | undefined;
  private preview: { from: Point; to: Point; constrain: boolean } | null = null;
  private stamps = new Map<string, HTMLCanvasElement>();

  constructor(
    private readonly main: HTMLCanvasElement,
    private readonly overlay: HTMLCanvasElement,
    private readonly below: HTMLCanvasElement,
    private readonly above: HTMLCanvasElement,
  ) {
    this.mainCtx = main.getContext('2d', { willReadFrequently: true })!;
    this.overlayCtx = overlay.getContext('2d')!;
    this.selectionState = new Selection(main, this.mainCtx, {
      snapshot: () => this.snapshot(),
      render: () => this.render(),
      changed: () => this.changed(),
    });
    this.stack = singleLayer(this.newCanvas());
    below.width = above.width = main.width;
    below.height = above.height = main.height;
  }

  /** The layers, for the layers panel. */
  get layers(): LayerStack<unknown> { return this.stack; }
  /** False while the active layer is hidden, when drawing on it would be invisible. */
  get canDraw() { return activeLayer(this.stack).visible; }

  get width() { return this.main.width; }
  get height() { return this.main.height; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  get hasClipboard() { return this.selectionState.hasClipboard; }
  /** The selected rectangle, or null. */
  get selection(): Rect | null { return this.selectionState.rect; }

  private get color() { return this.useSecondary ? this.secondary : this.primary; }

  // ---------------------------------------------------------------------------
  // Pointer input. Coordinates are canvas pixels.
  // ---------------------------------------------------------------------------

  pointerDown(p: Point, opts: { button: number; shift: boolean; alt?: boolean }) {
    this.useSecondary = opts.button === 2; // right mouse button draws with the secondary colour
    this.start = p;
    this.last = p;

    if (this.tool !== 'select' || opts.alt) this.commitFloating();

    // Alt+click is the eyedropper from any tool; right button or Shift sends it to the secondary colour.
    if (opts.alt || this.tool === 'eyedropper') {
      this.pickColor(p, this.useSecondary || opts.shift ? 'secondary' : 'primary');
      return;
    }
    if (!this.canDraw) return;

    switch (this.tool) {
      case 'brush':
      case 'pencil':
      case 'eraser':
        this.snapshot();
        this.gesture = 'stroke';
        this.spacingLeft = 0;
        this.firstDab(p);
        if (this.tool === 'brush' && this.brush === 'spray') {
          // keep spraying while the button is held still
          this.sprayTimer = window.setInterval(() => this.spray(this.last), 30);
        }
        break;
      case 'shape':
        this.gesture = 'shape';
        this.preview = { from: p, to: p, constrain: opts.shift };
        this.render();
        break;
      case 'select':
        this.gesture = 'select';
        this.selectionState.pointerDown(p);
        break;
      case 'fill':
        this.floodFill(p, this.color);
        break;
    }
  }

  pointerMove(p: Point, opts: { shift: boolean }) {
    switch (this.gesture) {
      case 'stroke':
        this.strokeTo(p);
        this.last = p;
        break;
      case 'shape':
        this.preview = { from: this.start, to: p, constrain: opts.shift };
        this.render();
        break;
      case 'select':
        this.selectionState.pointerMove(p);
        break;
    }
  }

  pointerUp(p: Point, opts: { shift: boolean }) {
    switch (this.gesture) {
      case 'stroke':
        window.clearInterval(this.sprayTimer);
        this.sprayTimer = undefined;
        this.changed();
        break;
      case 'shape': {
        const preview = this.preview;
        this.preview = null;
        if (preview && (preview.from.x !== p.x || preview.from.y !== p.y)) {
          this.snapshot();
          this.drawShape(this.mainCtx, this.start, p, opts.shift);
        }
        this.render();
        break;
      }
      case 'select':
        this.selectionState.pointerUp();
        break;
    }
    this.gesture = 'none';
  }

  // ---------------------------------------------------------------------------
  // Eyedropper and flood fill
  // ---------------------------------------------------------------------------

  /**
   * Reads one pixel of the flattened picture (any floating selection is dropped onto it first, so
   * what you see is what you pick). Colours have no alpha, so the pixel's RGB is used as is.
   * A fully transparent pixel has no colour: nothing is picked. Returns the hex, or null.
   */
  pickColor(p: Point, slot: 'primary' | 'secondary'): string | null {
    this.commitFloating();
    const x = Math.floor(p.x), y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
    const pixel = this.flattened().getContext('2d')!.getImageData(x, y, 1, 1).data;
    if (pixel[3] === 0) return null;
    const hex = rgbToHex(pixel[0], pixel[1], pixel[2]);
    this.onPick(hex, slot);
    return hex;
  }

  /**
   * Bucket fill of the region under `p`, as one undo step. The pixel work is in flood-fill.ts;
   * this method only takes the picture off the canvas and puts it back.
   */
  floodFill(p: Point, color: string) {
    const x = Math.floor(p.x), y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;

    const image = this.mainCtx.getImageData(0, 0, this.width, this.height);
    if (!floodFill(image, { x, y }, hexToRgb(color), this.tolerance)) return; // nothing changed: no undo step

    // The canvas itself is still untouched, so the snapshot captures the pre-fill picture.
    this.snapshot();
    this.mainCtx.putImageData(image, 0, 0);
    this.changed();
  }

  // ---------------------------------------------------------------------------
  // Tool state
  // ---------------------------------------------------------------------------

  setTool(tool: Tool) {
    if (tool === this.tool) return;
    this.commitFloating();
    if (tool !== 'select') this.selectionState.unselect();
    this.tool = tool;
    this.render();
    this.changed();
  }

  // ---------------------------------------------------------------------------
  // Layers
  // ---------------------------------------------------------------------------

  selectLayer(id: number) {
    if (id === this.stack.activeId) return;
    this.commitFloating();
    this.selectionState.unselect();
    this.activate(id);
    this.render();
    this.changed();
  }

  addLayer() {
    this.restack(addLayer(this.stack, this.newCanvas()));
  }

  removeLayer(id: number) {
    this.restack(removeLayer(this.stack, id));
  }

  moveLayer(id: number, by: 1 | -1) {
    this.restack(moveLayer(this.stack, id, by));
  }

  toggleLayer(id: number) {
    this.commitFloating();
    this.selectionState.unselect();
    this.record({ type: 'visibility', layerId: id });
    this.stack = toggleLayer(this.stack, id);
    this.composite();
    this.render();
    this.changed();
  }

  /** Switches to a stack with layers added, removed or reordered, as one undo step. */
  private restack(next: LayerStack<HTMLCanvasElement>) {
    if (next === this.stack) return;
    this.commitFloating();
    this.selectionState.unselect();
    this.record({ type: 'layers', stack: this.capture() });
    this.storeActive();
    this.stack = next;
    this.showActive();
    this.render();
    this.changed();
  }

  private activate(id: number) {
    if (id === this.stack.activeId) return;
    this.storeActive();
    this.stack = { ...this.stack, activeId: id };
    this.showActive();
  }

  /** Copies `main` back into the active layer's own canvas. */
  private storeActive() {
    const context = activeLayer(this.stack).content.getContext('2d')!;
    context.clearRect(0, 0, this.width, this.height);
    context.drawImage(this.main, 0, 0);
  }

  /** Puts the active layer's pixels into `main`, and the other layers around it. */
  private showActive() {
    const canvas = activeLayer(this.stack).content;
    this.mainCtx.putImageData(canvas.getContext('2d')!.getImageData(0, 0, this.width, this.height), 0, 0);
    this.composite();
  }

  /** Redraws the flattened layers under and over the active one. */
  private composite() {
    const active = this.stack.layers.findIndex(l => l.id === this.stack.activeId);
    const below = this.below.getContext('2d')!;
    const above = this.above.getContext('2d')!;
    below.clearRect(0, 0, this.width, this.height);
    above.clearRect(0, 0, this.width, this.height);
    this.stack.layers.forEach((layer, i) => {
      if (i !== active && layer.visible) (i < active ? below : above).drawImage(layer.content, 0, 0);
    });
    this.main.style.visibility = this.canDraw ? '' : 'hidden';
  }

  private newCanvas(width = this.width, height = this.height): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d', { willReadFrequently: true });
    return canvas;
  }

  /** The canvas holding a layer's current pixels. */
  private pixelsOf(id: number): HTMLCanvasElement {
    return id === this.stack.activeId ? this.main : this.stack.layers.find(l => l.id === id)!.content;
  }

  /** A copy of every layer's pixels. */
  capture(): LayerStack<ImageData> {
    return {
      activeId: this.stack.activeId,
      layers: this.stack.layers.map(layer => ({
        ...layer,
        content: this.pixelsOf(layer.id).getContext('2d')!.getImageData(0, 0, this.width, this.height),
      })),
    };
  }

  private restore(saved: LayerStack<ImageData>) {
    this.stack = {
      activeId: saved.activeId,
      layers: saved.layers.map(layer => {
        const canvas = this.newCanvas();
        canvas.getContext('2d')!.putImageData(layer.content, 0, 0);
        return { ...layer, content: canvas };
      }),
    };
    this.showActive();
  }

  // ---------------------------------------------------------------------------
  // Document actions
  // ---------------------------------------------------------------------------

  /** Replaces the picture with an image and sizes the canvas to fit. */
  loadImage(img: CanvasImageSource & { width: number; height: number }) {
    this.loadLayers([{ name: 'Layer 1', visible: true, image: img }]);
  }

  /** Replaces the picture with layers, bottom first. The first image sets the canvas size. */
  loadLayers(layers: { name: string; visible: boolean; image: CanvasImageSource & { width: number; height: number } }[]) {
    this.setSize(layers[0].image.width, layers[0].image.height);
    this.stack = stackOf(layers.map(({ name, visible, image }) => {
      const canvas = this.newCanvas();
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      return makeLayer(name, canvas, visible);
    }));
    this.showActive();
    this.changed();
  }

  /** Changes the canvas size, keeping the top-left part of every layer. Clears undo history. */
  resize(width: number, height: number) {
    this.commitFloating();
    this.storeActive();
    const kept = this.stack;
    this.setSize(width, height);
    this.stack = {
      ...kept,
      layers: kept.layers.map(layer => {
        const canvas = this.newCanvas();
        canvas.getContext('2d')!.drawImage(layer.content, 0, 0);
        return { ...layer, content: canvas };
      }),
    };
    this.showActive();
  }

  /** Erases the active layer. */
  clear() {
    this.commitFloating();
    this.snapshot();
    this.mainCtx.clearRect(0, 0, this.width, this.height);
    this.selectionState.unselect();
    this.render();
  }

  /** Starts a fresh transparent picture with one layer. */
  reset(width = this.width, height = this.height) {
    this.setSize(width, height);
    this.stack = singleLayer(this.newCanvas());
    this.mainCtx.clearRect(0, 0, width, height);
    this.composite();
    this.changed();
  }

  /** The visible layers flattened into a new canvas. */
  private flattened(): HTMLCanvasElement {
    const canvas = this.newCanvas();
    const context = canvas.getContext('2d')!;
    for (const layer of this.stack.layers) {
      if (layer.visible) context.drawImage(this.pixelsOf(layer.id), 0, 0);
    }
    return canvas;
  }

  /** The drawing as it looks (a floating selection is dropped first), for exporting. */
  exportCanvas(): HTMLCanvasElement {
    this.commitFloating();
    return this.flattened();
  }

  /** Each layer on its own canvas, bottom first, for saving. */
  layerCanvases(): { name: string; visible: boolean; canvas: HTMLCanvasElement }[] {
    this.commitFloating();
    return this.stack.layers.map(({ id, name, visible }) => ({ name, visible, canvas: this.pixelsOf(id) }));
  }

  memoryUsage(): MemoryUsage {
    // One canvas per layer, plus main, below, above and the overlay; four bytes per pixel.
    const content = (this.stack.layers.length + 4) * this.width * this.height * 4;
    const history = [...this.undoStack, ...this.redoStack].reduce((sum, step) => sum + stepBytes(step), 0);
    return { content, history };
  }

  // ---------------------------------------------------------------------------
  // Undo / redo
  // ---------------------------------------------------------------------------

  undo() {
    this.travel(this.undoStack, this.redoStack);
  }

  redo() {
    this.travel(this.redoStack, this.undoStack);
  }

  /** Takes a step off one stack, applies it, and puts its opposite on the other. */
  private travel(from: Step[], to: Step[]) {
    this.commitFloating();
    const step = from.pop();
    if (!step) return;
    switch (step.type) {
      case 'pixels':
        this.activate(step.layerId);
        to.push(this.pixelStep());
        this.mainCtx.putImageData(step.image, 0, 0);
        break;
      case 'visibility':
        to.push(step);
        this.stack = toggleLayer(this.stack, step.layerId);
        this.composite();
        break;
      case 'layers':
        to.push({ type: 'layers', stack: this.capture() });
        this.restore(step.stack);
        break;
    }
    this.selectionState.unselect();
    this.render();
    this.changed();
  }

  private pixelStep(): Step {
    return { type: 'pixels', layerId: this.stack.activeId, image: this.mainCtx.getImageData(0, 0, this.width, this.height) };
  }

  /** Saves the active layer as it is now, so the next change can be undone. */
  private snapshot() {
    this.record(this.pixelStep());
  }

  private record(step: Step) {
    this.undoStack.push(step);
    this.redoStack = [];
    // Big canvases use a lot of memory per step, so cap by size, not count (but always keep a few).
    let bytes = this.undoStack.reduce((sum, s) => sum + stepBytes(s), 0);
    while (this.undoStack.length > 5 && bytes > MAX_HISTORY_BYTES) bytes -= stepBytes(this.undoStack.shift()!);
    this.changed();
  }

  // ---------------------------------------------------------------------------
  // Selection and clipboard (see selection.ts)
  // ---------------------------------------------------------------------------

  selectAll() {
    this.selectionState.selectAll();
  }

  deselect() {
    this.selectionState.deselect();
  }

  /** Puts a floating selection down where it is. */
  commitFloating() {
    this.selectionState.commit();
  }

  /** Erases the selected pixels (or throws away a floating selection). */
  deleteSelection() {
    this.selectionState.erase();
  }

  copy() {
    return this.selectionState.copy();
  }

  async cut() {
    await this.selectionState.copy();
    this.selectionState.erase();
  }

  /** Pastes the editor's own clipboard. Returns false if it is empty. */
  pasteInternal(): boolean {
    return this.selectionState.pasteClipboard();
  }

  /** Pastes any image as a floating selection in the top-left corner, ready to move. */
  pasteCanvas(source: HTMLCanvasElement) {
    this.selectionState.paste(source);
  }

  // ---------------------------------------------------------------------------
  // Brushes
  // ---------------------------------------------------------------------------

  private firstDab(p: Point) {
    const context = this.mainCtx;
    if (this.tool === 'pencil') return this.pencilLine(p, p);
    if (this.tool === 'eraser') return this.line(p, p, true);

    switch (this.brush) {
      case 'round':
        context.fillStyle = this.color;
        context.beginPath();
        context.arc(p.x, p.y, this.size / 2, 0, TAU);
        context.fill();
        break;
      case 'soft':
        this.stamp(p);
        break;
      case 'spray':
        this.spray(p);
        break;
      case 'marker':
        this.markerSegment(p, p);
        break;
    }
  }

  private strokeTo(p: Point) {
    const from = this.last;
    if (this.tool === 'pencil') return this.pencilLine(from, p);
    if (this.tool === 'eraser') return this.line(from, p, true);

    switch (this.brush) {
      case 'round':
        this.line(from, p, false);
        break;
      case 'soft':
        this.stampAlong(from, p);
        break;
      case 'spray':
        this.spray(p);
        break;
      case 'marker':
        this.markerSegment(from, p);
        break;
    }
  }

  /** Smooth round line (also the eraser, which cuts a transparent hole). */
  private line(a: Point, b: Point, erase: boolean) {
    const context = this.mainCtx;
    context.save();
    if (erase) context.globalCompositeOperation = 'destination-out';
    context.strokeStyle = this.color;
    context.lineWidth = this.size;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
    context.stroke();
    context.restore();
  }

  /** Hard, pixel-exact square pixels: no anti-aliasing, like a real pencil tool. */
  private pencilLine(a: Point, b: Point) {
    const context = this.mainCtx;
    const pixelSize = Math.max(1, Math.round(this.size));
    const half = Math.floor(pixelSize / 2);
    context.fillStyle = this.color;

    // Bresenham's line algorithm: visits every pixel on the way from a to b.
    let x = Math.round(a.x), y = Math.round(a.y);
    const targetX = Math.round(b.x), targetY = Math.round(b.y);
    const dx = Math.abs(targetX - x), dy = -Math.abs(targetY - y);
    const stepX = x < targetX ? 1 : -1, stepY = y < targetY ? 1 : -1;
    let error = dx + dy;

    for (;;) {
      context.fillRect(x - half, y - half, pixelSize, pixelSize);
      if (x === targetX && y === targetY) break;
      const doubled = 2 * error;
      if (doubled >= dy) { error += dy; x += stepX; }
      if (doubled <= dx) { error += dx; y += stepY; }
    }
  }

  /** Soft brush: stamps a blurry dot repeatedly along the path. */
  private stamp(p: Point) {
    const dot = this.softStamp(this.color);
    this.mainCtx.drawImage(dot, p.x - dot.width / 2, p.y - dot.height / 2);
  }

  /** Stamps every `spacing` pixels along a→b. `spacingLeft` carries the remainder into the next segment. */
  private stampAlong(a: Point, b: Point) {
    const spacing = Math.max(1, this.size * 0.1);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    let along = this.spacingLeft;
    while (along <= length) {
      const t = length === 0 ? 0 : along / length;
      this.stamp({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      along += spacing;
    }
    this.spacingLeft = along - length;
  }

  /** A blurry round dot for the soft brush. Cached per colour and size, since it is drawn often. */
  private softStamp(color: string): HTMLCanvasElement {
    const key = `${color}|${Math.round(this.size)}`;
    const cached = this.stamps.get(key);
    if (cached) return cached;

    const diameter = Math.max(2, Math.ceil(this.size));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = diameter;
    const context = canvas.getContext('2d')!;
    const [red, green, blue] = hexToRgb(color);
    const gradient = context.createRadialGradient(diameter / 2, diameter / 2, 0, diameter / 2, diameter / 2, diameter / 2);
    gradient.addColorStop(0, `rgba(${red},${green},${blue},0.5)`);
    gradient.addColorStop(0.4, `rgba(${red},${green},${blue},0.35)`);
    gradient.addColorStop(1, `rgba(${red},${green},${blue},0)`);
    context.fillStyle = gradient;
    context.fillRect(0, 0, diameter, diameter);

    if (this.stamps.size > 40) this.stamps.clear();
    this.stamps.set(key, canvas);
    return canvas;
  }

  /** Spray paint: random single pixels inside a circle. */
  private spray(p: Point) {
    const context = this.mainCtx;
    context.fillStyle = this.color;
    const radius = this.size / 2;
    const dots = Math.max(6, Math.round(this.size * 0.8));
    for (let i = 0; i < dots; i++) {
      const angle = Math.random() * TAU;
      // sqrt spreads the dots evenly over the circle's area rather than bunching them in the middle.
      const distance = Math.sqrt(Math.random()) * radius;
      context.fillRect(
        Math.round(p.x + Math.cos(angle) * distance),
        Math.round(p.y + Math.sin(angle) * distance),
        1,
        1,
      );
    }
  }

  /** Marker: a flat chisel tip held at 45 degrees. */
  private markerSegment(a: Point, b: Point) {
    const angle = -Math.PI / 4;
    const dx = (Math.cos(angle) * this.size) / 2;
    const dy = (Math.sin(angle) * this.size) / 2;
    const context = this.mainCtx;
    context.fillStyle = this.color;
    context.strokeStyle = this.color;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(a.x - dx, a.y - dy);
    context.lineTo(a.x + dx, a.y + dy);
    context.lineTo(b.x + dx, b.y + dy);
    context.lineTo(b.x - dx, b.y - dy);
    context.closePath();
    context.fill();
    context.stroke();
  }

  // ---------------------------------------------------------------------------
  // Shapes
  // ---------------------------------------------------------------------------

  /**
   * Outline uses the primary colour for the stroke. Fill uses the primary colour for the
   * inside. Both strokes in primary and fills with secondary. Right mouse swaps the two.
   * `constrain` (Shift) makes squares, circles and 45-degree lines.
   */
  private drawShape(context: CanvasRenderingContext2D, a: Point, b: Point, constrain: boolean) {
    let end = b;
    const dx = b.x - a.x, dy = b.y - a.y;
    if (constrain) {
      if (this.shape === 'line') {
        const step = Math.PI / 4;
        const angle = Math.round(Math.atan2(dy, dx) / step) * step;
        const length = Math.hypot(dx, dy);
        end = { x: a.x + Math.cos(angle) * length, y: a.y + Math.sin(angle) * length };
      } else {
        const longest = Math.max(Math.abs(dx), Math.abs(dy));
        end = { x: a.x + (dx < 0 ? -longest : longest), y: a.y + (dy < 0 ? -longest : longest) };
      }
    }

    const main = this.useSecondary ? this.secondary : this.primary;
    const other = this.useSecondary ? this.primary : this.secondary;
    const left = Math.min(a.x, end.x), top = Math.min(a.y, end.y);
    const width = Math.abs(end.x - a.x), height = Math.abs(end.y - a.y);

    context.save();
    context.lineWidth = this.size;
    context.lineJoin = 'miter';
    context.lineCap = 'round';
    context.beginPath();
    if (this.shape === 'line') {
      context.moveTo(a.x, a.y);
      context.lineTo(end.x, end.y);
      context.strokeStyle = main;
      context.stroke();
    } else {
      if (this.shape === 'rect') context.rect(left, top, width, height);
      else context.ellipse(left + width / 2, top + height / 2, width / 2, height / 2, 0, 0, TAU);

      if (this.shapeMode === 'fill') {
        context.fillStyle = main;
        context.fill();
      } else {
        if (this.shapeMode === 'both') {
          context.fillStyle = other;
          context.fill();
        }
        context.strokeStyle = main;
        context.stroke();
      }
    }
    context.restore();
  }

  // ---------------------------------------------------------------------------
  // Overlay + housekeeping
  // ---------------------------------------------------------------------------

  /** Redraws everything temporary: floating pixels, shape preview, selection outline. */
  render() {
    const overlay = this.overlayCtx;
    overlay.clearRect(0, 0, this.width, this.height);

    this.selectionState.drawFloating(overlay);
    if (this.preview) this.drawShape(overlay, this.preview.from, this.preview.to, this.preview.constrain);
    this.selectionState.drawOutline(overlay);
  }

  private setSize(width: number, height: number) {
    const w = Math.max(1, Math.min(4096, Math.round(width)));
    const h = Math.max(1, Math.min(4096, Math.round(height)));
    this.main.width = this.overlay.width = this.below.width = this.above.width = w;
    this.main.height = this.overlay.height = this.below.height = this.above.height = h;
    this.undoStack = [];
    this.redoStack = [];
    this.selectionState.reset();
    this.render();
    this.changed();
  }

  private changed() {
    this.onChange();
  }
}

function stepBytes(step: Step): number {
  switch (step.type) {
    case 'pixels': return step.image.data.byteLength;
    case 'visibility': return 0;
    case 'layers': return step.stack.layers.reduce((sum, layer) => sum + layer.content.data.byteLength, 0);
  }
}
