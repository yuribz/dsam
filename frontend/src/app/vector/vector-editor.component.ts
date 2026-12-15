import { Component, ElementRef, HostListener, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Asset, AssetService } from '../core/asset.service';
import { downloadBlob, safeFileName } from '../core/download';
import { describeError } from '../core/errors';
import { exportImage, rasterizeSvg } from '../core/image-export';
import { ColorPanelComponent } from '../shared/color-panel.component';
import { EditorFrameComponent } from '../shared/editor-frame.component';
import { ExportFormat, ExportMenuComponent, IMAGE_EXPORTS } from '../shared/export-menu.component';
import { IconComponent } from '../shared/icon.component';
import { ZoomDirective } from '../shared/zoom.directive';
import { BooleanOp, Point, Region, booleanOp } from './boolean';

/**
 * One object on the canvas. Pen uses all points; line, rect and ellipse use the first two as
 * corners; path (the result of a boolean operation) uses `rings`, filled even-odd.
 */
interface Shape {
  kind: 'pen' | 'line' | 'rect' | 'ellipse' | 'path';
  pts: Point[];
  rings?: Region;
  stroke: string;
  fill: string | null;
  width: number;
}

type Tool = 'builder' | 'pen' | 'line' | 'rect' | 'ellipse' | 'eraser';
type DrawTool = Exclude<Tool, 'builder' | 'eraser'>;

const W = 800;
const H = 600;
/** How many straight edges stand in for an ellipse in boolean operations. */
const ELLIPSE_STEPS = 128;

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

@Component({
  selector: 'app-vector-editor',
  imports: [FormsModule, EditorFrameComponent, ExportMenuComponent, ColorPanelComponent, IconComponent, ZoomDirective],
  template: `
    <app-editor-frame
      [kind]="'vector'"
      [current]="current()"
      [status]="status()"
      (save)="save($event)"
      (nameChange)="docName.set($event)"
      (newDoc)="newDoc()"
      (open)="openAsset($event)"
      (deleted)="onDeleted($event)">

      <app-export-menu bar [formats]="exportFormats" [serverFormats]="serverFormats()" (exportAs)="exportAs($event)">
        <label title="Pixel size of PNG/JPEG/WebP/BMP/GIF exports. SVG is always resolution-independent.">Scale
          <select [value]="scale()" (change)="scale.set(+$any($event.target).value)">
            <option value="1">1× ({{ W }}×{{ H }})</option>
            <option value="2">2×</option>
            <option value="4">4×</option>
          </select>
        </label>
      </app-export-menu>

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
                        <button class="menu-item" (click)="newDoc(); closeMenu()">New drawing</button>
                      }
                      @case ('Object') {
                        @for (o of booleanOps; track o.id) {
                          <button class="menu-item" [disabled]="selected().length < 2" (click)="combine(o.id); closeMenu()">{{ o.label }}</button>
                        }
                        <button class="menu-item" [disabled]="shapes().length === 0" (click)="clear(); closeMenu()">Clear all</button>
                      }
                      @case ('Selection') {
                        <button class="menu-item" (click)="selectAll(); closeMenu()">Select all <kbd>Ctrl+A</kbd></button>
                        <button class="menu-item" [disabled]="!selected().length" (click)="deselect(); closeMenu()">Deselect <kbd>Esc</kbd></button>
                        <button class="menu-item" [disabled]="!selected().length" (click)="deleteSelection(); closeMenu()">Delete selection <kbd>Del</kbd></button>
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
          <span class="muted">{{ shapes().length }} shapes</span>
          <button class="icon-btn" (click)="undo()" [disabled]="!history().length" title="Undo (Ctrl+Z)" aria-label="Undo">
            <app-icon name="undo" />
          </button>
          <button class="icon-btn" (click)="redo()" [disabled]="!future().length" title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
            <app-icon name="redo" />
          </button>
        </div>

        <div class="props" aria-label="Tool properties">
          <span class="props-title">{{ toolLabel() }}</span>

          @if (tool() === 'builder') {
            <div class="opts-group">
              @for (o of booleanOps; track o.id) {
                <button [disabled]="selected().length < 2" [title]="o.hint" (click)="combine(o.id)">{{ o.label }}</button>
              }
            </div>
            <span class="muted">
              {{ selected().length ? selected().length + ' selected' : 'Click shapes to select them' }}
            </span>
          } @else if (tool() === 'eraser') {
            <span class="muted">Click a shape to delete it</span>
          } @else {
            <button class="swatch-btn" [class.on]="activeColor() === 'primary'" (click)="activeColor.set('primary')">
              <span class="swatch" [style.background]="stroke()"></span>Stroke
            </button>
            @if (tool() === 'rect' || tool() === 'ellipse') {
              <label><input type="checkbox" [(ngModel)]="useFill" /> Fill</label>
              <button class="swatch-btn" [class.on]="activeColor() === 'secondary'" [disabled]="!useFill"
                      (click)="activeColor.set('secondary')">
                <span class="swatch" [style.background]="fill()"></span>Fill colour
              </button>
            }
            <label class="opts-row">Width
              <input type="range" min="1" max="40" [(ngModel)]="width" />
              <span class="val">{{ width }}</span>
            </label>
          }
        </div>
      </div>

      <div class="fill ws">
        <nav class="toolbox" aria-label="Tools">
          @for (t of tools; track t.id) {
            <button class="icon-btn" [class.on]="tool() === t.id" [title]="t.label + ' (' + t.key + ')'"
                    [attr.aria-label]="t.label" (click)="setTool(t.id)">
              <app-icon [name]="t.icon" />
            </button>
          }
        </nav>

        <div class="scroller" appZoom #zoom="appZoom">
          <svg
            #svg
            class="vec"
            [attr.viewBox]="'0 0 ' + W + ' ' + H"
            [attr.width]="W"
            [attr.height]="H"
            (pointerdown)="down($event)"
            (pointermove)="move($event)"
            (pointerup)="up()"
            (pointercancel)="up()">
            <rect width="100%" height="100%" fill="#5e5e6e" />
            @for (s of drawn(); track $index; let i = $index) {
              @switch (s.kind) {
                @case ('pen') {
                  <path [attr.d]="penD(s)" [attr.stroke]="s.stroke" [attr.stroke-width]="s.width"
                        fill="none" stroke-linecap="round" stroke-linejoin="round"
                        [attr.pointer-events]="hitArea()"
                        [attr.data-erasable]="clickable(i)"
                        (pointerdown)="shapeDown($event, i)" />
                }
                @case ('line') {
                  <line [attr.x1]="s.pts[0].x" [attr.y1]="s.pts[0].y" [attr.x2]="s.pts[1].x" [attr.y2]="s.pts[1].y"
                        [attr.stroke]="s.stroke" [attr.stroke-width]="s.width" stroke-linecap="round"
                        [attr.data-erasable]="tool() === 'eraser' ? '' : null"
                        (pointerdown)="shapeDown($event, i)" />
                }
                @case ('rect') {
                  <rect [attr.x]="box(s).x" [attr.y]="box(s).y" [attr.width]="box(s).w" [attr.height]="box(s).h"
                        [attr.stroke]="s.stroke" [attr.stroke-width]="s.width" [attr.fill]="s.fill ?? 'none'"
                        stroke-linejoin="round"
                        [attr.pointer-events]="hitArea()"
                        [attr.data-erasable]="clickable(i)"
                        (pointerdown)="shapeDown($event, i)" />
                }
                @case ('ellipse') {
                  <ellipse [attr.cx]="box(s).x + box(s).w / 2" [attr.cy]="box(s).y + box(s).h / 2"
                           [attr.rx]="box(s).w / 2" [attr.ry]="box(s).h / 2"
                           [attr.stroke]="s.stroke" [attr.stroke-width]="s.width" [attr.fill]="s.fill ?? 'none'"
                           [attr.pointer-events]="hitArea()"
                           [attr.data-erasable]="clickable(i)"
                           (pointerdown)="shapeDown($event, i)" />
                }
                @case ('path') {
                  <path [attr.d]="ringsD(s.rings!)" [attr.stroke]="s.stroke" [attr.stroke-width]="s.width"
                        [attr.fill]="s.fill ?? 'none'" fill-rule="evenodd" stroke-linecap="round" stroke-linejoin="round"
                        [attr.pointer-events]="hitArea()"
                        [attr.data-erasable]="clickable(i)"
                        (pointerdown)="shapeDown($event, i)" />
                }
              }
            }

            <!-- Selection outlines. The lowest one (the base for Subtract) is drawn in orange. -->
            @for (d of outlines(); track $index; let first = $first) {
              <path [attr.d]="d" fill="none" [attr.stroke]="first ? '#f08c00' : '#3b6cf6'" stroke-width="2"
                    stroke-dasharray="6 4" vector-effect="non-scaling-stroke" pointer-events="none" />
            }
          </svg>
        </div>

        <app-color-panel
          [primary]="stroke()" (primaryChange)="stroke.set($event)"
          [secondary]="fill()" (secondaryChange)="fill.set($event); useFill = true"
          [(active)]="activeColor"
          [bottom]="16" />

        @if (showHelp()) {
          <div class="help">
            <strong>Shortcuts</strong>
            <dl>
              <dt>V</dt><dd>Shape builder</dd>
              <dt>P</dt><dd>Pen</dd>
              <dt>L</dt><dd>Line</dd>
              <dt>R</dt><dd>Rectangle</dd>
              <dt>O</dt><dd>Ellipse</dd>
              <dt>E</dt><dd>Eraser</dd>
              <dt>X</dt><dd>Swap stroke and fill colors</dd>
              <dt>D</dt><dd>Default colors</dd>
              <dt>Ctrl+Z / Ctrl+Shift+Z</dt><dd>Undo / redo</dd>
              <dt>Ctrl+A</dt><dd>Select all closed shapes</dd>
              <dt>Wheel</dt><dd>Zoom at the cursor</dd>
              <dt>Middle / Space+drag</dt><dd>Pan</dd>
              <dt>Delete</dt><dd>Delete selection</dd>
              <dt>Esc</dt><dd>Deselect</dd>
            </dl>
          </div>
        }
      </div>
    </app-editor-frame>
  `,
})
export class VectorEditorComponent implements OnInit {
  private api = inject(AssetService);
  private svgRef = viewChild.required<ElementRef<SVGSVGElement>>('svg');

  readonly W = W;
  readonly H = H;
  readonly tools: { id: Tool; label: string; key: string; icon: string }[] = [
    { id: 'builder', label: 'Shape builder', key: 'V', icon: 'builder' },
    { id: 'pen', label: 'Pen', key: 'P', icon: 'pencil' },
    { id: 'line', label: 'Line', key: 'L', icon: 'line' },
    { id: 'rect', label: 'Rectangle', key: 'R', icon: 'rect' },
    { id: 'ellipse', label: 'Ellipse', key: 'O', icon: 'ellipse' },
    { id: 'eraser', label: 'Eraser', key: 'E', icon: 'eraser' },
  ];
  readonly booleanOps: { id: BooleanOp; label: string; hint: string }[] = [
    { id: 'union', label: 'Union', hint: 'Merge the selected shapes into one' },
    { id: 'subtract', label: 'Subtract', hint: 'Cut the other shapes out of the lowest one (orange outline)' },
    { id: 'intersect', label: 'Intersect', hint: 'Keep only where all selected shapes overlap' },
    { id: 'exclude', label: 'Exclude', hint: 'Keep everything except the overlaps' },
  ];
  readonly menus = ['File', 'Object', 'Selection', 'Settings'] as const;

  current = signal<Asset | null>(null);
  status = signal('');
  tool = signal<Tool>('pen');
  readonly toolLabel = computed(() => this.tools.find(t => t.id === this.tool())?.label ?? '');
  openMenu = signal<string | null>(null);
  showHelp = signal(false);

  shapes = signal<Shape[]>([]);
  /** Indices into `shapes`, lowest first. */
  selected = signal<number[]>([]);
  /** Shape being dragged out right now. */
  private draft = signal<Shape | null>(null);
  /** Shape lists before each change, for undo. */
  history = signal<Shape[][]>([]);
  /** Shape lists undone, for redo. */
  future = signal<Shape[][]>([]);
  /** What the user sees: committed shapes plus the one being drawn. */
  drawn = computed(() => {
    const d = this.draft();
    return d ? [...this.shapes(), d] : this.shapes();
  });
  readonly outlines = computed(() => {
    const shapes = this.shapes();
    return this.selected().map(i => this.ringsD(this.region(shapes[i])!));
  });

  stroke = signal('#1d2330');
  fill = signal('#ffd166');
  activeColor = signal<'primary' | 'secondary'>('primary');
  // Form fields bound with ngModel.
  useFill = false;
  width = 4;

  // --- drawing ---------------------------------------------------------------

  setTool(t: Tool) {
    this.tool.set(t);
    if (t !== 'builder') this.deselect();
  }

  down(e: PointerEvent) {
    const tool = this.tool();
    if (tool === 'builder') {
      // Clicks on shapes are handled by shapeDown; this is a click on empty canvas.
      if (e.target === this.svgRef().nativeElement) this.deselect();
      return;
    }
    if (tool === 'eraser') return;

    const p = this.point(e);
    this.svgRef().nativeElement.setPointerCapture(e.pointerId);
    this.draft.set({
      kind: tool as DrawTool,
      pts: [p, p],
      stroke: this.stroke(),
      fill: this.useFill && tool !== 'line' && tool !== 'pen' ? this.fill() : null,
      width: this.width,
    });
  }

  move(e: PointerEvent) {
    const d = this.draft();
    if (!d) return;
    const p = this.point(e);
    const pts = d.kind === 'pen' ? [...d.pts, p] : [d.pts[0], p];
    this.draft.set({ ...d, pts });
  }

  up() {
    const d = this.draft();
    if (!d) return;
    this.draft.set(null);

    // A pen click with no movement still makes a dot.
    const shape = d.kind === 'pen' && d.pts.length === 1 ? { ...d, pts: [d.pts[0], d.pts[0]] } : d;
    this.commit([...this.shapes(), shape]);
  }

  shapeDown(e: PointerEvent, index: number) {
    if (this.tool() === 'eraser') {
      e.stopPropagation();
      this.commit(this.shapes().filter((_, i) => i !== index));
    } else if (this.tool() === 'builder') {
      e.stopPropagation();
      if (!this.region(this.shapes()[index])) {
        this.status.set('Only closed shapes can be combined');
        return;
      }
      this.selected.update(sel =>
        sel.includes(index) ? sel.filter(i => i !== index) : [...sel, index].sort((a, b) => a - b),
      );
    }
  }

  /** In the builder, clicking anywhere inside a shape picks it, even if it has no fill. */
  hitArea() {
    return this.tool() === 'builder' ? 'all' : null;
  }

  clickable(index: number) {
    const tool = this.tool();
    return (tool === 'eraser' || tool === 'builder') && index < this.shapes().length ? '' : null;
  }

  // --- shape builder -----------------------------------------------------------

  /** The area a shape covers, as polygons. Lines and tiny pen marks have none. */
  private region(s: Shape): Region | null {
    switch (s.kind) {
      case 'line':
        return null;
      case 'pen':
        return s.pts.length >= 3 ? [s.pts] : null;
      case 'path':
        return s.rings ?? null;
      case 'rect': {
        const { x, y, w, h } = this.box(s);
        if (!w || !h) return null;
        return [[{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]];
      }
      case 'ellipse': {
        const { x, y, w, h } = this.box(s);
        if (!w || !h) return null;
        return [Array.from({ length: ELLIPSE_STEPS }, (_, i) => {
          const a = (2 * Math.PI * i) / ELLIPSE_STEPS;
          return { x: x + (w / 2) * (1 + Math.cos(a)), y: y + (h / 2) * (1 + Math.sin(a)) };
        })];
      }
    }
  }

  /** Replaces the selected shapes with their combination, styled like the lowest one. */
  combine(op: BooleanOp) {
    const picked = this.selected();
    if (picked.length < 2) return;
    const shapes = this.shapes();
    const rings = booleanOp(picked.map(i => this.region(shapes[i])!), op);
    if (!rings.length) {
      this.status.set('Nothing would be left, so the shapes were kept');
      return;
    }
    const base = shapes[picked[0]];
    const next = shapes.filter((_, i) => !picked.includes(i));
    // Nothing below the lowest pick was removed, so its index is still right.
    next.splice(picked[0], 0, { kind: 'path', pts: [], rings, stroke: base.stroke, fill: base.fill, width: base.width });
    this.commit(next);
    this.selected.set([picked[0]]);
    this.status.set(`${this.booleanOps.find(o => o.id === op)!.label} done`);
  }

  selectAll() {
    this.setTool('builder');
    this.selected.set(this.shapes().flatMap((s, i) => (this.region(s) ? [i] : [])));
  }

  deselect() {
    this.selected.set([]);
  }

  deleteSelection() {
    const picked = this.selected();
    if (picked.length) this.commit(this.shapes().filter((_, i) => !picked.includes(i)));
  }

  // --- history -----------------------------------------------------------------

  private commit(next: Shape[]) {
    this.history.update(h => [...h, this.shapes()].slice(-50));
    this.future.set([]);
    this.shapes.set(next);
    this.deselect(); // indices no longer match
  }

  undo() {
    const h = this.history();
    if (h.length === 0) return;
    this.deselect();
    this.future.update(f => [...f, this.shapes()]);
    this.shapes.set(h[h.length - 1]);
    this.history.set(h.slice(0, -1));
  }

  redo() {
    const f = this.future();
    if (f.length === 0) return;
    this.deselect();
    this.history.update(h => [...h, this.shapes()]);
    this.shapes.set(f[f.length - 1]);
    this.future.set(f.slice(0, -1));
  }

  clear() {
    this.commit([]);
  }

  /** Swaps in a whole drawing, forgetting selection and history. */
  private reset(shapes: Shape[]) {
    this.deselect();
    this.shapes.set(shapes);
    this.history.set([]);
    this.future.set([]);
  }

  // --- menu bar + keyboard -------------------------------------------------------

  toggleMenu(name: string) {
    this.openMenu.set(this.openMenu() === name ? null : name);
  }

  closeMenu() {
    this.openMenu.set(null);
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (isTyping(e.target)) return;
    const k = e.key.toLowerCase();

    if (e.ctrlKey || e.metaKey) {
      if (k === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.redo(); else this.undo();
      } else if (k === 'y') {
        e.preventDefault();
        this.redo();
      } else if (k === 'a') {
        e.preventDefault();
        this.selectAll();
      }
      return;
    }

    const tool = this.tools.find(t => t.key.toLowerCase() === k);
    if (tool) return this.setTool(tool.id);

    switch (k) {
      case 'x': {
        const stroke = this.stroke();
        this.stroke.set(this.fill());
        this.fill.set(stroke);
        break;
      }
      case 'd': this.stroke.set('#000000'); this.fill.set('#ffffff'); break;
      case 'delete':
      case 'backspace':
        if (this.selected().length) { e.preventDefault(); this.deleteSelection(); }
        break;
      case 'escape': this.closeMenu(); this.deselect(); break;
      case '?': this.showHelp.set(!this.showHelp()); break;
    }
  }

  private point(e: PointerEvent): Point {
    const r = this.svgRef().nativeElement.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * W) / r.width, y: ((e.clientY - r.top) * H) / r.height };
  }

  // Geometry helpers used by the template and the SVG writer.
  penD(s: Shape): string {
    return 'M ' + s.pts.map(p => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ');
  }

  ringsD(rings: Region): string {
    return rings.map(r => 'M ' + r.map(p => `${+p.x.toFixed(3)} ${+p.y.toFixed(3)}`).join(' L ') + ' Z').join(' ');
  }

  box(s: Shape) {
    const [a, b] = s.pts;
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  }

  // --- SVG <-> shapes --------------------------------------------------------

  /** Writes the shapes as a plain SVG document. */
  toSvg(): string {
    const lines = this.shapes().map(s => {
      const common = `stroke="${s.stroke}" stroke-width="${s.width}" fill="${s.fill ?? 'none'}" stroke-linecap="round" stroke-linejoin="round"`;
      switch (s.kind) {
        case 'pen':
          return `  <path d="${this.penD(s)}" ${common} />`;
        case 'path':
          return `  <path d="${this.ringsD(s.rings!)}" fill-rule="evenodd" ${common} />`;
        case 'line':
          return `  <line x1="${s.pts[0].x}" y1="${s.pts[0].y}" x2="${s.pts[1].x}" y2="${s.pts[1].y}" ${common} />`;
        case 'rect': {
          const b = this.box(s);
          return `  <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" ${common} />`;
        }
        case 'ellipse': {
          const b = this.box(s);
          return `  <ellipse cx="${b.x + b.w / 2}" cy="${b.y + b.h / 2}" rx="${b.w / 2}" ry="${b.h / 2}" ${common} />`;
        }
      }
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">\n${lines.join('\n')}\n</svg>\n`;
  }

  /** Reads back the subset of SVG this editor writes, so saved files stay editable. */
  fromSvg(text: string): Shape[] {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const num = (el: Element, name: string) => Number(el.getAttribute(name) ?? 0);
    const points = (d: string) => {
      const nums = d.match(/-?[\d.]+/g)?.map(Number) ?? [];
      const pts: Point[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
      return pts;
    };
    const out: Shape[] = [];

    for (const el of Array.from(doc.querySelectorAll('path, line, rect, ellipse'))) {
      const fillAttr = el.getAttribute('fill');
      const style = {
        stroke: el.getAttribute('stroke') ?? '#1d2330',
        fill: fillAttr && fillAttr !== 'none' ? fillAttr : null,
        width: num(el, 'stroke-width') || 4,
      };

      switch (el.tagName) {
        case 'path': {
          const d = el.getAttribute('d') ?? '';
          if (d.includes('Z')) {
            // Closed rings: the result of a boolean operation.
            const rings = d.split('M').map(points).filter(r => r.length >= 3);
            if (rings.length) out.push({ kind: 'path', pts: [], rings, ...style });
          } else {
            const pts = points(d);
            if (pts.length) out.push({ kind: 'pen', pts, ...style, fill: null });
          }
          break;
        }
        case 'line':
          out.push({
            kind: 'line',
            pts: [{ x: num(el, 'x1'), y: num(el, 'y1') }, { x: num(el, 'x2'), y: num(el, 'y2') }],
            ...style,
            fill: null,
          });
          break;
        case 'rect': {
          const x = num(el, 'x');
          const y = num(el, 'y');
          out.push({
            kind: 'rect',
            pts: [{ x, y }, { x: x + num(el, 'width'), y: y + num(el, 'height') }],
            ...style,
          });
          break;
        }
        case 'ellipse': {
          const cx = num(el, 'cx');
          const cy = num(el, 'cy');
          const rx = num(el, 'rx');
          const ry = num(el, 'ry');
          out.push({
            kind: 'ellipse',
            pts: [{ x: cx - rx, y: cy - ry }, { x: cx + rx, y: cy + ry }],
            ...style,
          });
          break;
        }
      }
    }
    return out;
  }

  // --- load / save -----------------------------------------------------------

  openAsset(asset: Asset) {
    this.api.download(asset).subscribe({
      next: async blob => {
        this.reset(this.fromSvg(await blob.text()));
        this.current.set(asset);
        this.status.set(`Opened “${asset.name}”`);
      },
      error: err => this.status.set(`Open failed: ${err.message}`),
    });
  }

  // --- export ----------------------------------------------------------------

  /** SVG as-is, then raster formats (the browser draws the SVG; BMP/GIF are finished by the server). */
  readonly exportFormats: ExportFormat[] = [{ id: 'svg', label: 'SVG' }, ...IMAGE_EXPORTS];
  docName = signal('');
  scale = signal(1);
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
      const svg = this.toSvg();
      const blob = format === 'svg'
        ? new Blob([svg], { type: 'image/svg+xml' })
        : await exportImage(this.api, await rasterizeSvg(svg, W, H, this.scale()), format);
      downloadBlob(blob, `${base}.${format}`);
      this.status.set(`Exported ${base}.${format}`);
    } catch (err) {
      this.status.set(`Export failed: ${await describeError(err)}`);
    }
  }

  save(name: string) {
    const blob = new Blob([this.toSvg()], { type: 'image/svg+xml' });
    this.api.save({ id: this.current()?.id, kind: 'vector', name, blob, filename: 'asset.svg' }).subscribe({
      next: asset => {
        this.current.set(asset);
        this.status.set(`Saved “${asset.name}”`);
      },
      error: err => this.status.set(`Save failed: ${err.error?.error ?? err.message}`),
    });
  }

  newDoc() {
    this.current.set(null);
    this.reset([]);
    this.status.set('New drawing');
  }

  onDeleted(id: string) {
    if (this.current()?.id === id) this.current.set(null);
    this.status.set('Deleted');
  }
}
