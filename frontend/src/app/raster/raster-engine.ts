import { hexToRgb, rgbToHex } from '../shared/color';

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

export type Tool = 'brush' | 'pencil' | 'eraser' | 'shape' | 'select' | 'eyedropper' | 'fill';
export type BrushType = 'round' | 'soft' | 'spray' | 'marker';
export type ShapeType = 'line' | 'rect' | 'ellipse';
export type ShapeMode = 'outline' | 'fill' | 'both';

const TAU = Math.PI * 2;
const MAX_HISTORY_BYTES = 200_000_000;

type Gesture = 'none' | 'stroke' | 'shape' | 'sel-new' | 'sel-pending' | 'sel-move';

/**
 * All the canvas logic for the raster editor, with no Angular in it.
 *
 * Two stacked canvases:
 *  - `main`    the actual picture (this is what gets saved)
 *  - `overlay` temporary things: shape previews, the selection outline, and a
 *              selection that is being moved ("floating")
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

  selection: Rect | null = null;
  /** Called when undo/redo/selection state changes, so the UI can refresh. */
  onChange: () => void = () => {};
  /** Called when the eyedropper picked a colour (hex, no alpha) for the given slot. */
  onPick: (hex: string, slot: 'primary' | 'secondary') => void = () => {};

  private readonly ctx: CanvasRenderingContext2D;
  private readonly octx: CanvasRenderingContext2D;

  private undoStack: ImageData[] = [];
  private redoStack: ImageData[] = [];

  private gesture: Gesture = 'none';
  private start: Point = { x: 0, y: 0 };
  private last: Point = { x: 0, y: 0 };
  private useSecondary = false;
  private spacingLeft = 0;
  private sprayTimer: number | undefined;
  private preview: { a: Point; b: Point; constrain: boolean } | null = null;

  /** Pixels lifted out of the picture while the user drags or after a paste. */
  private floating: { canvas: HTMLCanvasElement; x: number; y: number } | null = null;
  private floatOrigin: Point = { x: 0, y: 0 };
  private clipboard: HTMLCanvasElement | null = null;
  private stamps = new Map<string, HTMLCanvasElement>();

  constructor(private readonly main: HTMLCanvasElement, private readonly overlay: HTMLCanvasElement) {
    this.ctx = main.getContext('2d', { willReadFrequently: true })!;
    this.octx = overlay.getContext('2d')!;
  }

  get width() { return this.main.width; }
  get height() { return this.main.height; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  get hasClipboard() { return this.clipboard !== null; }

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
        this.preview = { a: p, b: p, constrain: opts.shift };
        this.render();
        break;
      case 'select':
        this.beginSelect(p);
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
        this.preview = { a: this.start, b: p, constrain: opts.shift };
        this.render();
        break;
      case 'sel-new':
        this.selection = this.rectBetween(this.start, p);
        this.render();
        break;
      case 'sel-pending':
        if (Math.hypot(p.x - this.start.x, p.y - this.start.y) <= 2) break;
        this.lift();
        this.gesture = 'sel-move';
        this.floatOrigin = { x: this.floating!.x, y: this.floating!.y };
        this.moveFloating(p);
        break;
      case 'sel-move':
        this.moveFloating(p);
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
        const pv = this.preview;
        this.preview = null;
        if (pv && (pv.a.x !== p.x || pv.a.y !== p.y)) {
          this.snapshot();
          this.drawShape(this.ctx, this.start, p, opts.shift);
        }
        this.render();
        break;
      }
      case 'sel-new':
        if (!this.selection || this.selection.w < 2 || this.selection.h < 2) this.selection = null;
        this.render();
        this.changed();
        break;
      case 'sel-pending':
      case 'sel-move':
        this.changed();
        break;
    }
    this.gesture = 'none';
  }

  // ---------------------------------------------------------------------------
  // Eyedropper and flood fill
  // ---------------------------------------------------------------------------

  /**
   * Reads one pixel of the main canvas (any floating selection is dropped onto it first, so
   * what you see is what you pick). Colours have no alpha, so the pixel's RGB is used as is.
   * A fully transparent pixel has no colour: nothing is picked. Returns the hex, or null.
   */
  pickColor(p: Point, slot: 'primary' | 'secondary'): string | null {
    this.commitFloating();
    const x = Math.floor(p.x), y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
    const d = this.ctx.getImageData(x, y, 1, 1).data;
    if (d[3] === 0) return null;
    const hex = rgbToHex(d[0], d[1], d[2]);
    this.onPick(hex, slot);
    return hex;
  }

  /**
   * Contiguous (4-connected) scanline fill on the raw pixels. Pixels within `tolerance` of the
   * clicked pixel on every channel (including alpha) are replaced by the opaque colour, so
   * transparent areas fill too. Uses an explicit stack, one visited mask and one undo step.
   */
  floodFill(p: Point, color: string) {
    const w = this.width, h = this.height;
    const sx = Math.floor(p.x), sy = Math.floor(p.y);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) return;

    const img = this.ctx.getImageData(0, 0, w, h);
    const px = img.data;
    const px32 = new Uint32Array(px.buffer);
    const [fr, fg, fb] = hexToRgb(color);
    const tol = Math.max(0, Math.min(255, Math.round(this.tolerance)));

    const si = sy * w + sx;
    const sr = px[si * 4], sg = px[si * 4 + 1], sb = px[si * 4 + 2], sa = px[si * 4 + 3];
    // Opaque fill colour in the platform's byte order.
    const fillPx = new Uint32Array(new Uint8ClampedArray([fr, fg, fb, 255]).buffer)[0];
    if (tol === 0 && px32[si] === fillPx) return; // nothing would change: no undo step

    const seed = px32[si];
    const matches = (i: number) => {
      if (px32[i] === seed) return true;
      if (tol === 0) return false;
      const j = i * 4;
      return (
        Math.abs(px[j] - sr) <= tol && Math.abs(px[j + 1] - sg) <= tol &&
        Math.abs(px[j + 2] - sb) <= tol && Math.abs(px[j + 3] - sa) <= tol
      );
    };

    const seen = new Uint8Array(w * h);
    let stack = new Int32Array(1024);
    let top = 0;
    const push = (i: number) => {
      if (top === stack.length) { const n = new Int32Array(stack.length * 2); n.set(stack); stack = n; }
      stack[top++] = i;
    };

    push(si);
    while (top > 0) {
      const i = stack[--top];
      if (seen[i] || !matches(i)) continue;
      const y = (i / w) | 0;
      const row = y * w;
      let l = i, r = i;
      while (l > row && !seen[l - 1] && matches(l - 1)) l--;
      while (r < row + w - 1 && !seen[r + 1] && matches(r + 1)) r++;
      for (let k = l; k <= r; k++) { seen[k] = 1; px32[k] = fillPx; }
      // Queue one seed per run of matching pixels on the rows above and below.
      for (let dy = -1; dy <= 1; dy += 2) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        const off = dy * w; // l and r are absolute indices, so the row above/below is just +/- w
        let inRun = false;
        for (let k = l; k <= r; k++) {
          const ok = !seen[k + off] && matches(k + off);
          if (ok && !inRun) push(k + off);
          inRun = ok;
        }
      }
    }

    // The canvas itself is still untouched, so the snapshot captures the pre-fill picture.
    this.snapshot();
    this.ctx.putImageData(img, 0, 0);
    this.changed();
  }

  // ---------------------------------------------------------------------------
  // Tool state
  // ---------------------------------------------------------------------------

  setTool(tool: Tool) {
    if (tool === this.tool) return;
    this.commitFloating();
    if (tool !== 'select') this.selection = null;
    this.tool = tool;
    this.render();
    this.changed();
  }

  // ---------------------------------------------------------------------------
  // Document actions
  // ---------------------------------------------------------------------------

  /** Replaces the picture with an image and sizes the canvas to fit. */
  loadImage(img: CanvasImageSource & { width: number; height: number }) {
    this.setSize(img.width, img.height);
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.ctx.drawImage(img, 0, 0);
  }

  /** Changes the canvas size, keeping the picture's top-left part. Clears undo history. */
  resize(width: number, height: number) {
    const keep = document.createElement('canvas');
    keep.width = this.width;
    keep.height = this.height;
    keep.getContext('2d')!.drawImage(this.main, 0, 0);

    this.setSize(width, height);
    this.ctx.drawImage(keep, 0, 0);
  }

  clear() {
    this.commitFloating();
    this.snapshot();
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.selection = null;
    this.render();
  }

  /** Starts a fresh transparent picture. */
  reset(width = this.width, height = this.height) {
    this.setSize(width, height);
    this.ctx.clearRect(0, 0, width, height);
  }

  /** The drawing as a canvas (a floating selection is dropped first), for exporting in other formats. */
  exportCanvas(): HTMLCanvasElement {
    this.commitFloating();
    return this.main;
  }

  async toBlob(): Promise<Blob> {
    this.commitFloating();
    return new Promise((resolve, reject) =>
      this.main.toBlob(b => (b ? resolve(b) : reject(new Error('Could not encode the canvas.'))), 'image/png'),
    );
  }

  // ---------------------------------------------------------------------------
  // Undo / redo
  // ---------------------------------------------------------------------------

  undo() {
    this.commitFloating();
    const previous = this.undoStack.pop();
    if (!previous) return;
    this.redoStack.push(this.ctx.getImageData(0, 0, this.width, this.height));
    this.ctx.putImageData(previous, 0, 0);
    this.selection = null;
    this.render();
    this.changed();
  }

  redo() {
    this.commitFloating();
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(this.ctx.getImageData(0, 0, this.width, this.height));
    this.ctx.putImageData(next, 0, 0);
    this.selection = null;
    this.render();
    this.changed();
  }

  /** Saves the current picture so the next change can be undone. */
  private snapshot() {
    this.undoStack.push(this.ctx.getImageData(0, 0, this.width, this.height));
    this.redoStack = [];
    // Big canvases use a lot of memory per snapshot, so cap by size, not count.
    const maxEntries = Math.max(5, Math.floor(MAX_HISTORY_BYTES / (this.width * this.height * 4)));
    while (this.undoStack.length > maxEntries) this.undoStack.shift();
    this.changed();
  }

  // ---------------------------------------------------------------------------
  // Selection, clipboard
  // ---------------------------------------------------------------------------

  selectAll() {
    this.commitFloating();
    this.selection = { x: 0, y: 0, w: this.width, h: this.height };
    this.render();
    this.changed();
  }

  deselect() {
    this.commitFloating();
    this.selection = null;
    this.render();
    this.changed();
  }

  /** Puts a floating selection down where it is. */
  commitFloating() {
    const f = this.floating;
    if (!f) return;
    this.ctx.drawImage(f.canvas, f.x, f.y);
    this.floating = null;
    this.selection = this.clipToCanvas({ x: f.x, y: f.y, w: f.canvas.width, h: f.canvas.height });
    this.render();
    this.changed();
  }

  /** Erases the selected pixels (or throws away a floating selection). */
  deleteSelection() {
    if (this.floating) {
      this.floating = null; // the pixels were already removed from the picture when lifted
      this.selection = null;
    } else if (this.selection) {
      this.snapshot();
      const s = this.selection;
      this.ctx.clearRect(s.x, s.y, s.w, s.h);
    } else {
      return;
    }
    this.render();
    this.changed();
  }

  async copy() {
    const src = this.floating?.canvas ?? this.cropSelection();
    if (!src) return;
    const copy = document.createElement('canvas');
    copy.width = src.width;
    copy.height = src.height;
    copy.getContext('2d')!.drawImage(src, 0, 0);
    this.clipboard = copy;
    this.changed();

    // Also put it on the system clipboard so other apps can paste it. Best effort.
    try {
      const blob = await new Promise<Blob | null>(r => copy.toBlob(r, 'image/png'));
      if (blob && 'ClipboardItem' in window) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      }
    } catch {
      /* clipboard permission denied: the internal clipboard still works */
    }
  }

  async cut() {
    await this.copy();
    this.deleteSelection();
  }

  /** Pastes the editor's own clipboard. Returns false if it is empty. */
  pasteInternal(): boolean {
    if (!this.clipboard) return false;
    this.pasteCanvas(this.clipboard);
    return true;
  }

  /** Pastes any image as a floating selection in the top-left corner, ready to move. */
  pasteCanvas(source: HTMLCanvasElement) {
    this.commitFloating();
    this.snapshot();
    const copy = document.createElement('canvas');
    copy.width = source.width;
    copy.height = source.height;
    copy.getContext('2d')!.drawImage(source, 0, 0);
    this.floating = { canvas: copy, x: 0, y: 0 };
    this.selection = { x: 0, y: 0, w: copy.width, h: copy.height };
    this.render();
    this.changed();
  }

  private beginSelect(p: Point) {
    const inside = (r: Rect | null) => !!r && p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

    if (this.floating && inside(this.selection)) {
      this.gesture = 'sel-move';
      this.floatOrigin = { x: this.floating.x, y: this.floating.y };
    } else if (!this.floating && inside(this.selection)) {
      this.gesture = 'sel-pending'; // lift the pixels only once the pointer actually moves
    } else {
      this.commitFloating();
      this.selection = null;
      this.gesture = 'sel-new';
      this.render();
      this.changed();
    }
  }

  /** Cuts the selected pixels out of the picture into a movable layer. */
  private lift() {
    const s = this.selection;
    if (!s) return;
    this.snapshot();
    const layer = this.cropSelection()!;
    this.ctx.clearRect(s.x, s.y, s.w, s.h);
    this.floating = { canvas: layer, x: s.x, y: s.y };
  }

  private moveFloating(p: Point) {
    const f = this.floating;
    if (!f) return;
    f.x = Math.round(this.floatOrigin.x + p.x - this.start.x);
    f.y = Math.round(this.floatOrigin.y + p.y - this.start.y);
    this.selection = { x: f.x, y: f.y, w: f.canvas.width, h: f.canvas.height };
    this.render();
  }

  private cropSelection(): HTMLCanvasElement | null {
    const s = this.selection;
    if (!s) return null;
    const c = document.createElement('canvas');
    c.width = s.w;
    c.height = s.h;
    c.getContext('2d')!.drawImage(this.main, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h);
    return c;
  }

  private rectBetween(a: Point, b: Point): Rect {
    const x0 = Math.max(0, Math.min(this.width, Math.round(Math.min(a.x, b.x))));
    const y0 = Math.max(0, Math.min(this.height, Math.round(Math.min(a.y, b.y))));
    const x1 = Math.max(0, Math.min(this.width, Math.round(Math.max(a.x, b.x))));
    const y1 = Math.max(0, Math.min(this.height, Math.round(Math.max(a.y, b.y))));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  private clipToCanvas(r: Rect): Rect | null {
    const x0 = Math.max(0, r.x);
    const y0 = Math.max(0, r.y);
    const x1 = Math.min(this.width, r.x + r.w);
    const y1 = Math.min(this.height, r.y + r.h);
    return x1 - x0 > 0 && y1 - y0 > 0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }

  // ---------------------------------------------------------------------------
  // Brushes
  // ---------------------------------------------------------------------------

  private firstDab(p: Point) {
    const c = this.ctx;
    if (this.tool === 'pencil') return this.pencilLine(p, p);
    if (this.tool === 'eraser') return this.line(p, p, true);

    switch (this.brush) {
      case 'round':
        c.fillStyle = this.color;
        c.beginPath();
        c.arc(p.x, p.y, this.size / 2, 0, TAU);
        c.fill();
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
    const a = this.last;
    if (this.tool === 'pencil') return this.pencilLine(a, p);
    if (this.tool === 'eraser') return this.line(a, p, true);

    switch (this.brush) {
      case 'round':
        this.line(a, p, false);
        break;
      case 'soft':
        this.stampAlong(a, p);
        break;
      case 'spray':
        this.spray(p);
        break;
      case 'marker':
        this.markerSegment(a, p);
        break;
    }
  }

  /** Smooth round line (also the eraser, which cuts a transparent hole). */
  private line(a: Point, b: Point, erase: boolean) {
    const c = this.ctx;
    c.save();
    if (erase) c.globalCompositeOperation = 'destination-out';
    c.strokeStyle = this.color;
    c.lineWidth = this.size;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(a.x, a.y);
    c.lineTo(b.x, b.y);
    c.stroke();
    c.restore();
  }

  /** Hard, pixel-exact square pixels: no anti-aliasing, like a real pencil tool. */
  private pencilLine(a: Point, b: Point) {
    const c = this.ctx;
    const s = Math.max(1, Math.round(this.size));
    const half = Math.floor(s / 2);
    c.fillStyle = this.color;

    let x = Math.round(a.x), y = Math.round(a.y);
    const x1 = Math.round(b.x), y1 = Math.round(b.y);
    const dx = Math.abs(x1 - x), dy = -Math.abs(y1 - y);
    const sx = x < x1 ? 1 : -1, sy = y < y1 ? 1 : -1;
    let err = dx + dy;

    for (;;) {
      c.fillRect(x - half, y - half, s, s); // Bresenham: every pixel on the way
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
  }

  /** Soft brush: stamps a blurry dot repeatedly along the path. */
  private stamp(p: Point) {
    const s = this.softStamp(this.color);
    this.ctx.drawImage(s, p.x - s.width / 2, p.y - s.height / 2);
  }

  private stampAlong(a: Point, b: Point) {
    const spacing = Math.max(1, this.size * 0.1);
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    let d = this.spacingLeft;
    while (d <= dist) {
      const t = dist === 0 ? 0 : d / dist;
      this.stamp({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      d += spacing;
    }
    this.spacingLeft = d - dist;
  }

  private softStamp(color: string): HTMLCanvasElement {
    const key = `${color}|${Math.round(this.size)}`;
    const cached = this.stamps.get(key);
    if (cached) return cached;

    const d = Math.max(2, Math.ceil(this.size));
    const c = document.createElement('canvas');
    c.width = c.height = d;
    const g = c.getContext('2d')!;
    const [r, gr, b] = hexToRgb(color);
    const grad = g.createRadialGradient(d / 2, d / 2, 0, d / 2, d / 2, d / 2);
    grad.addColorStop(0, `rgba(${r},${gr},${b},0.5)`);
    grad.addColorStop(0.4, `rgba(${r},${gr},${b},0.35)`);
    grad.addColorStop(1, `rgba(${r},${gr},${b},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, d, d);

    if (this.stamps.size > 40) this.stamps.clear();
    this.stamps.set(key, c);
    return c;
  }

  /** Spray paint: random single pixels inside a circle. */
  private spray(p: Point) {
    const c = this.ctx;
    c.fillStyle = this.color;
    const radius = this.size / 2;
    const dots = Math.max(6, Math.round(this.size * 0.8));
    for (let i = 0; i < dots; i++) {
      const angle = Math.random() * TAU;
      const dist = Math.sqrt(Math.random()) * radius;
      c.fillRect(Math.round(p.x + Math.cos(angle) * dist), Math.round(p.y + Math.sin(angle) * dist), 1, 1);
    }
  }

  /** Marker: a flat chisel tip held at 45 degrees. */
  private markerSegment(a: Point, b: Point) {
    const angle = -Math.PI / 4;
    const dx = (Math.cos(angle) * this.size) / 2;
    const dy = (Math.sin(angle) * this.size) / 2;
    const c = this.ctx;
    c.fillStyle = this.color;
    c.strokeStyle = this.color;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(a.x - dx, a.y - dy);
    c.lineTo(a.x + dx, a.y + dy);
    c.lineTo(b.x + dx, b.y + dy);
    c.lineTo(b.x - dx, b.y - dy);
    c.closePath();
    c.fill();
    c.stroke();
  }

  // ---------------------------------------------------------------------------
  // Shapes
  // ---------------------------------------------------------------------------

  /**
   * Outline uses the primary colour for the stroke. Fill uses the primary colour for the
   * inside. Both strokes in primary and fills with secondary. Right mouse swaps the two.
   * `constrain` (Shift) makes squares, circles and 45-degree lines.
   */
  private drawShape(c: CanvasRenderingContext2D, a: Point, b: Point, constrain: boolean) {
    let end = b;
    const dx = b.x - a.x, dy = b.y - a.y;
    if (constrain) {
      if (this.shape === 'line') {
        const step = Math.PI / 4;
        const angle = Math.round(Math.atan2(dy, dx) / step) * step;
        const len = Math.hypot(dx, dy);
        end = { x: a.x + Math.cos(angle) * len, y: a.y + Math.sin(angle) * len };
      } else {
        const m = Math.max(Math.abs(dx), Math.abs(dy));
        end = { x: a.x + (dx < 0 ? -m : m), y: a.y + (dy < 0 ? -m : m) };
      }
    }

    const main = this.useSecondary ? this.secondary : this.primary;
    const other = this.useSecondary ? this.primary : this.secondary;
    const x = Math.min(a.x, end.x), y = Math.min(a.y, end.y);
    const w = Math.abs(end.x - a.x), h = Math.abs(end.y - a.y);

    c.save();
    c.lineWidth = this.size;
    c.lineJoin = 'miter';
    c.lineCap = 'round';
    c.beginPath();
    if (this.shape === 'line') {
      c.moveTo(a.x, a.y);
      c.lineTo(end.x, end.y);
      c.strokeStyle = main;
      c.stroke();
    } else {
      if (this.shape === 'rect') c.rect(x, y, w, h);
      else c.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, TAU);

      if (this.shapeMode === 'fill') {
        c.fillStyle = main;
        c.fill();
      } else {
        if (this.shapeMode === 'both') {
          c.fillStyle = other;
          c.fill();
        }
        c.strokeStyle = main;
        c.stroke();
      }
    }
    c.restore();
  }

  // ---------------------------------------------------------------------------
  // Overlay + housekeeping
  // ---------------------------------------------------------------------------

  /** Redraws everything temporary: floating pixels, shape preview, selection outline. */
  render() {
    const o = this.octx;
    o.clearRect(0, 0, this.width, this.height);

    if (this.floating) o.drawImage(this.floating.canvas, this.floating.x, this.floating.y);
    if (this.preview) this.drawShape(o, this.preview.a, this.preview.b, this.preview.constrain);

    const s = this.selection;
    if (s) {
      o.save();
      o.lineWidth = 1;
      o.strokeStyle = '#fff';
      o.strokeRect(s.x + 0.5, s.y + 0.5, s.w - 1, s.h - 1);
      o.setLineDash([5, 5]);
      o.strokeStyle = '#000';
      o.strokeRect(s.x + 0.5, s.y + 0.5, s.w - 1, s.h - 1);
      o.restore();
    }
  }

  private setSize(width: number, height: number) {
    const w = Math.max(1, Math.min(4096, Math.round(width)));
    const h = Math.max(1, Math.min(4096, Math.round(height)));
    this.main.width = this.overlay.width = w;
    this.main.height = this.overlay.height = h;
    this.undoStack = [];
    this.redoStack = [];
    this.selection = null;
    this.floating = null;
    this.render();
    this.changed();
  }

  private changed() {
    this.onChange();
  }
}
