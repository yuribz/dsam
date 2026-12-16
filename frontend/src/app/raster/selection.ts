import type { Point, Rect } from './raster-engine';

/** What the selection needs from its engine: an undo step, a redraw, and a "something changed" ping. */
export interface SelectionHost {
  snapshot(): void;
  render(): void;
  changed(): void;
}

/** Pixels that were lifted out of the picture, drawn on the overlay until they are dropped. */
interface FloatingLayer {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
}

/**
 * The rectangular selection, the pixels lifted out of it, and the editor's own clipboard.
 *
 * Two canvases are involved. `main` is the picture (what gets saved). The overlay only shows
 * temporary things, drawn by drawFloating() and drawOutline(). A selection starts as an outline.
 * Once its pixels are lifted they become a "floating" layer on the overlay, so the picture is not
 * touched while the user drags. The layer is stamped onto the picture when it is dropped: by
 * Enter, by changing tool, or by any action that needs the picture itself (see commit()).
 *
 * Gestures, started by pointerDown():
 *  - press on empty space            -> `new`:     drag out a rectangle
 *  - press inside, nothing lifted    -> `pending`: lift the pixels once the pointer moves more than
 *                                                  2px, so a plain click cuts nothing out
 *  - press inside, pixels lifted     -> `move`:    drag the floating layer around
 */
export class Selection {
  private selected: Rect | null = null;
  private floating: FloatingLayer | null = null;
  /** Where the floating layer was when a move started. */
  private floatOrigin: Point = { x: 0, y: 0 };
  private clipboard: HTMLCanvasElement | null = null;

  private gesture: 'idle' | 'new' | 'pending' | 'move' = 'idle';
  private start: Point = { x: 0, y: 0 };

  constructor(
    private readonly main: HTMLCanvasElement,
    private readonly mainCtx: CanvasRenderingContext2D,
    private readonly host: SelectionHost,
  ) {}

  /** The selected rectangle, or null. Read-only: change it through the methods below. */
  get rect(): Rect | null { return this.selected; }
  get hasClipboard(): boolean { return this.clipboard !== null; }

  private get width() { return this.main.width; }
  private get height() { return this.main.height; }

  // --- gestures ---------------------------------------------------------------

  pointerDown(p: Point) {
    this.start = p;
    const s = this.selected;
    const inside = !!s && p.x >= s.x && p.x < s.x + s.w && p.y >= s.y && p.y < s.y + s.h;

    if (this.floating && inside) {
      this.gesture = 'move';
      this.floatOrigin = { x: this.floating.x, y: this.floating.y };
    } else if (!this.floating && inside) {
      this.gesture = 'pending';
    } else {
      this.commit();
      this.selected = null;
      this.gesture = 'new';
      this.host.render();
      this.host.changed();
    }
  }

  pointerMove(p: Point) {
    switch (this.gesture) {
      case 'new':
        this.selected = this.rectBetween(this.start, p);
        this.host.render();
        break;
      case 'pending':
        if (Math.hypot(p.x - this.start.x, p.y - this.start.y) <= 2) break; // still a click
        this.lift();
        this.gesture = 'move';
        this.floatOrigin = { x: this.floating!.x, y: this.floating!.y };
        this.moveFloating(p);
        break;
      case 'move':
        this.moveFloating(p);
        break;
    }
  }

  pointerUp() {
    switch (this.gesture) {
      case 'new':
        // A click or a sliver is not a selection.
        if (!this.selected || this.selected.w < 2 || this.selected.h < 2) this.selected = null;
        this.host.render();
        this.host.changed();
        break;
      case 'pending':
      case 'move':
        this.host.changed();
        break;
    }
    this.gesture = 'idle';
  }

  // --- changing the selection -------------------------------------------------

  /** Stamps a floating layer onto the picture where it sits. */
  commit() {
    const layer = this.floating;
    if (!layer) return;
    this.mainCtx.drawImage(layer.canvas, layer.x, layer.y);
    this.floating = null;
    this.selected = this.clipToCanvas({ x: layer.x, y: layer.y, w: layer.canvas.width, h: layer.canvas.height });
    this.host.render();
    this.host.changed();
  }

  selectAll() {
    this.commit();
    this.selected = { x: 0, y: 0, w: this.width, h: this.height };
    this.host.render();
    this.host.changed();
  }

  deselect() {
    this.commit();
    this.selected = null;
    this.host.render();
    this.host.changed();
  }

  /** Forgets the selection without drawing. Used when the picture itself is replaced. */
  unselect() {
    this.selected = null;
  }

  /** Forgets the selection and any floating layer without drawing. Used when the canvas is resized. */
  reset() {
    this.selected = null;
    this.floating = null;
  }

  /** Erases the selected pixels, or throws away a floating layer (its pixels were already lifted). */
  erase() {
    if (this.floating) {
      this.floating = null;
      this.selected = null;
    } else if (this.selected) {
      this.host.snapshot();
      const s = this.selected;
      this.mainCtx.clearRect(s.x, s.y, s.w, s.h);
    } else {
      return;
    }
    this.host.render();
    this.host.changed();
  }

  // --- clipboard --------------------------------------------------------------

  /** Copies the floating layer or the selected pixels to the editor's clipboard and the system's. */
  async copy() {
    const source = this.floating?.canvas ?? this.cropSelection();
    if (!source) return;
    this.clipboard = copyOf(source);
    this.host.changed();

    // Also put it on the system clipboard so other apps can paste it. Best effort.
    try {
      const blob = await new Promise<Blob | null>(resolve => this.clipboard!.toBlob(resolve, 'image/png'));
      if (blob && 'ClipboardItem' in window) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      }
    } catch {
      /* clipboard permission denied: the internal clipboard still works */
    }
  }

  /** Pastes the editor's own clipboard. Returns false if it is empty. */
  pasteClipboard(): boolean {
    if (!this.clipboard) return false;
    this.paste(this.clipboard);
    return true;
  }

  /** Pastes any image as a floating layer in the top-left corner, ready to move. */
  paste(source: HTMLCanvasElement) {
    this.commit();
    this.host.snapshot();
    const layer = copyOf(source);
    this.floating = { canvas: layer, x: 0, y: 0 };
    this.selected = { x: 0, y: 0, w: layer.width, h: layer.height };
    this.host.render();
    this.host.changed();
  }

  // --- drawing on the overlay -------------------------------------------------

  /** The floating pixels. Drawn before any shape preview, so the preview sits on top. */
  drawFloating(overlay: CanvasRenderingContext2D) {
    if (this.floating) overlay.drawImage(this.floating.canvas, this.floating.x, this.floating.y);
  }

  /** The dashed outline around the selection, drawn last so it is always visible. */
  drawOutline(overlay: CanvasRenderingContext2D) {
    const s = this.selected;
    if (!s) return;
    overlay.save();
    overlay.lineWidth = 1;
    // A white dash under a black dash keeps the outline visible on any background.
    overlay.strokeStyle = '#fff';
    overlay.strokeRect(s.x + 0.5, s.y + 0.5, s.w - 1, s.h - 1);
    overlay.setLineDash([5, 5]);
    overlay.strokeStyle = '#000';
    overlay.strokeRect(s.x + 0.5, s.y + 0.5, s.w - 1, s.h - 1);
    overlay.restore();
  }

  // --- helpers ----------------------------------------------------------------

  /** Cuts the selected pixels out of the picture into a movable floating layer. */
  private lift() {
    const s = this.selected;
    if (!s) return;
    this.host.snapshot();
    const layer = this.cropSelection()!;
    this.mainCtx.clearRect(s.x, s.y, s.w, s.h);
    this.floating = { canvas: layer, x: s.x, y: s.y };
  }

  private moveFloating(p: Point) {
    const f = this.floating;
    if (!f) return;
    f.x = Math.round(this.floatOrigin.x + p.x - this.start.x);
    f.y = Math.round(this.floatOrigin.y + p.y - this.start.y);
    this.selected = { x: f.x, y: f.y, w: f.canvas.width, h: f.canvas.height };
    this.host.render();
  }

  /** The selected pixels as a new canvas. */
  private cropSelection(): HTMLCanvasElement | null {
    const s = this.selected;
    if (!s) return null;
    const crop = document.createElement('canvas');
    crop.width = s.w;
    crop.height = s.h;
    crop.getContext('2d')!.drawImage(this.main, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h);
    return crop;
  }

  /** The rectangle between two points, clamped to the picture. */
  private rectBetween(a: Point, b: Point): Rect {
    const x0 = Math.max(0, Math.min(this.width, Math.round(Math.min(a.x, b.x))));
    const y0 = Math.max(0, Math.min(this.height, Math.round(Math.min(a.y, b.y))));
    const x1 = Math.max(0, Math.min(this.width, Math.round(Math.max(a.x, b.x))));
    const y1 = Math.max(0, Math.min(this.height, Math.round(Math.max(a.y, b.y))));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** The part of a rectangle that lies on the picture, or null if none does. */
  private clipToCanvas(r: Rect): Rect | null {
    const x0 = Math.max(0, r.x);
    const y0 = Math.max(0, r.y);
    const x1 = Math.min(this.width, r.x + r.w);
    const y1 = Math.min(this.height, r.y + r.h);
    return x1 - x0 > 0 && y1 - y0 > 0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }
}

/** A separate canvas with the same pixels, so later edits to the source cannot change it. */
function copyOf(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas');
  copy.width = source.width;
  copy.height = source.height;
  copy.getContext('2d')!.drawImage(source, 0, 0);
  return copy;
}
