import { firstValueFrom } from 'rxjs';
import { Component, ElementRef, HostListener, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Asset, AssetService } from '../core/asset.service';
import { downloadBlob, safeFileName } from '../core/download';
import { describeError } from '../core/errors';
import { UnsavedWork, saveTarget } from '../core/unsaved';
import { exportImage, rasterizeSvg } from '../core/image-export';
import { ColorBarComponent } from '../shared/color-bar.component';
import { EditorFrameComponent } from '../shared/editor-frame.component';
import { ExportFormat, FileMenuComponent, IMAGE_EXPORTS } from '../shared/file-menu.component';
import { IconComponent } from '../shared/icon.component';
import { ZoomDirective } from '../shared/zoom.directive';
import { BooleanOp, Point, Region, booleanOp } from './boolean';
import {
  PathNode, Subpath, corners, ellipseSubpath, flatten, parsePathD, pathD, smoothNode, translateSubs,
} from './path';

/**
 * One object on the canvas. Pen uses all points; line, rect and ellipse use the first two as
 * corners; path (the result of a boolean operation) uses `rings`, filled even-odd; bezier (drawn
 * with the curve tool, or any shape after its nodes were edited) uses `subs`.
 */
interface Shape {
  kind: 'pen' | 'line' | 'rect' | 'ellipse' | 'path' | 'bezier';
  pts: Point[];
  rings?: Region;
  subs?: Subpath[];
  stroke: string;
  fill: string | null;
  width: number;
}

type Tool = 'select' | 'node' | 'builder' | 'curve' | 'pen' | 'line' | 'rect' | 'ellipse' | 'eraser';
type DrawTool = 'pen' | 'line' | 'rect' | 'ellipse';

/** Tools that keep the shape selection when you switch between them. */
const SELECTING: Tool[] = ['select', 'node', 'builder'];

/** A pointer drag in progress with the select, node or curve tool. */
type Drag =
  | { type: 'shapes'; from: Point; before: Shape[]; moved: boolean }
  | { type: 'nodes'; from: Point; before: Shape[]; moved: boolean }
  | { type: 'handle'; from: Point; before: Shape[]; moved: boolean; key: string; side: 'in' | 'out'; mirror: boolean }
  | { type: 'marquee'; from: Point; add: boolean }
  | { type: 'curve'; from: Point; index: number };

const nodeKey = (shape: number, sub: number, node: number) => `${shape},${sub},${node}`;
const parseKey = (key: string) => key.split(',').map(Number) as [number, number, number];

const W = 800;
const H = 600;
/** How many straight edges stand in for an ellipse in boolean operations. */
const ELLIPSE_STEPS = 128;

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

function moveNode(n: PathNode, dx: number, dy: number): PathNode {
  return translateSubs([{ closed: false, nodes: [n] }], dx, dy)[0].nodes[0];
}

function translateShape(s: Shape, dx: number, dy: number): Shape {
  const move = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
  return {
    ...s,
    pts: s.pts.map(move),
    rings: s.rings?.map(r => r.map(move)),
    subs: s.subs && translateSubs(s.subs, dx, dy),
  };
}

function asBezier(s: Shape, subs: Subpath[]): Shape {
  return { kind: 'bezier', pts: [], subs, stroke: s.stroke, fill: s.fill, width: s.width };
}

/** Both handles present and pointing opposite ways. */
function isSmooth(n: PathNode): boolean {
  if (!n.in || !n.out) return false;
  const a = Math.atan2(n.in.y - n.y, n.in.x - n.x);
  const b = Math.atan2(n.out.y - n.y, n.out.x - n.x);
  return Math.abs(Math.abs(a - b) - Math.PI) < 0.02;
}

/** Points along each subpath, including ones too short to enclose an area. */
function flattenOpen(subs: Subpath[]): Point[][] {
  return subs.map(sub => flatten([sub])?.flat() ?? sub.nodes);
}

@Component({
  selector: 'app-vector-editor',
  imports: [FormsModule, EditorFrameComponent, FileMenuComponent, ColorBarComponent, IconComponent, ZoomDirective],
  template: `
    <app-editor-frame
      #frame
      [kind]="'vector'"
      [current]="current()"
      [status]="status()"
      (open)="openAsset($event)"
      (deleted)="onDeleted($event)">

      <div tools class="topstack">
        <div class="menubar">
          <div class="menus">
            @if (openMenu() && openMenu() !== 'File') {
              <div class="menu-backdrop" (click)="closeMenu()"></div>
            }
            <app-file-menu [formats]="exportFormats" [serverFormats]="serverFormats()"
                           newLabel="New drawing" [open]="openMenu() === 'File'" (openChange)="openMenu.set($event ? 'File' : null)"
                           (newDoc)="newDoc()" (library)="frame.libraryOpen.set(true)"
                           (save)="save()" (saveAs)="save(true)" (exportAs)="exportAs($event)">
              <label exportOption class="menu-item" title="Pixel size of PNG/JPEG/WebP/BMP/GIF exports. SVG is always resolution-independent.">Export scale
                <select [value]="scale()" (change)="scale.set(+$any($event.target).value)">
                  <option value="1" [selected]="scale() === 1">1× ({{ W }}×{{ H }})</option>
                  <option value="2" [selected]="scale() === 2">2×</option>
                  <option value="4" [selected]="scale() === 4">4×</option>
                </select>
              </label>
            </app-file-menu>
            @for (m of menus; track m) {
              <div class="menu-wrap">
                <button [class.on]="openMenu() === m" [attr.aria-expanded]="openMenu() === m" (click)="toggleMenu(m)">{{ m }}</button>
                @if (openMenu() === m) {
                  <div class="menu-pop" role="menu">
                    @switch (m) {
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

        <div class="ribbon">
          <app-color-bar primaryLabel="Stroke" secondaryLabel="Fill"
                         [primary]="stroke()" (primaryChange)="stroke.set($event)"
                         [secondary]="fill()" (secondaryChange)="fill.set($event); useFill = true"
                         [(active)]="activeColor" />
          <div class="props" aria-label="Tool properties">
            <span class="props-title">{{ toolLabel() }}</span>

            @if (tool() === 'select') {
              <span class="muted">
                {{ selected().length ? selected().length + ' selected. Drag to move.' : 'Click or drag a box to select. Shift adds.' }}
              </span>
            } @else if (tool() === 'node') {
              <div class="opts-group">
                <button [disabled]="!selectedNodes().length" title="Give the selected nodes curve handles" (click)="setSmooth(true)">Smooth</button>
                <button [disabled]="!selectedNodes().length" title="Remove the selected nodes’ curve handles" (click)="setSmooth(false)">Corner</button>
                <button [disabled]="!selectedNodes().length" title="Delete the selected nodes (Del)" (click)="deleteNodes()">Delete</button>
              </div>
              <span class="muted">
                {{ !selected().length ? 'Click a shape to see its nodes' : selectedNodes().length ? selectedNodes().length + ' nodes selected' : 'Click or drag a box to select nodes' }}
              </span>
            } @else if (tool() === 'builder') {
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
              @if (tool() === 'rect' || tool() === 'ellipse' || tool() === 'curve') {
                <label><input type="checkbox" [(ngModel)]="useFill" /> Fill</label>
              }
              <label class="opts-row">Width
                <input type="range" min="1" max="40" [(ngModel)]="width" />
                <span class="val">{{ width }}</span>
              </label>
              @if (tool() === 'curve') {
                <span class="muted">Click: corner. Drag: curve. Click the first point to close, Enter to finish.</span>
              }
            }
          </div>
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
            <rect width="100%" height="100%" fill="#5e5e6e" pointer-events="none" />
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
                @case ('bezier') {
                  <path [attr.d]="bezierD(s)" [attr.stroke]="s.stroke" [attr.stroke-width]="s.width"
                        [attr.fill]="s.fill ?? 'none'" fill-rule="evenodd" stroke-linecap="round" stroke-linejoin="round"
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

            <!-- Invisible copies that catch the pointer, widened so thin strokes are easy to hit. -->
            @if (tool() === 'select' || tool() === 'node') {
              @for (s of shapes(); track $index; let i = $index) {
                <path class="hit" [attr.data-hit]="i" [attr.d]="shapeD(s)" stroke="transparent"
                      [attr.stroke-width]="hitWidth(s, zoom.level())" [attr.fill]="s.fill ? 'transparent' : 'none'"
                      fill-rule="evenodd" stroke-linecap="round" stroke-linejoin="round" />
              }
            }

            <!-- Selection outlines. In the builder, the lowest one (the base for Subtract) is orange. -->
            @for (d of outlines(); track $index; let first = $first) {
              <path [attr.d]="d" fill="none" [attr.stroke]="first && tool() === 'builder' ? '#f08c00' : '#3b6cf6'" stroke-width="2"
                    [attr.stroke-dasharray]="tool() === 'node' ? null : '6 4'" vector-effect="non-scaling-stroke" pointer-events="none" />
            }

            @if (tool() === 'node') {
              @for (n of nodeViews(); track n.key) {
                @for (h of n.handles; track h.side) {
                  <line [attr.x1]="n.x" [attr.y1]="n.y" [attr.x2]="h.x" [attr.y2]="h.y" stroke="#3b6cf6"
                        stroke-width="1" vector-effect="non-scaling-stroke" pointer-events="none" />
                  <circle class="grip" [attr.data-handle]="n.key + ',' + h.side" [attr.cx]="h.x" [attr.cy]="h.y"
                          [attr.r]="4 / zoom.level()" fill="#fff" stroke="#3b6cf6" stroke-width="1.5" vector-effect="non-scaling-stroke" />
                }
              }
              @for (n of nodeViews(); track n.key) {
                <rect class="grip" [attr.data-node]="n.key" [attr.x]="n.x - 4.5 / zoom.level()" [attr.y]="n.y - 4.5 / zoom.level()"
                      [attr.width]="9 / zoom.level()" [attr.height]="9 / zoom.level()" [attr.fill]="n.on ? '#3b6cf6' : '#fff'"
                      stroke="#3b6cf6" stroke-width="1.5" vector-effect="non-scaling-stroke" />
              }
            }

            @if (curve(); as c) {
              <path [attr.d]="curvePreview()" fill="none" [attr.stroke]="stroke()" [attr.stroke-width]="width"
                    stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              @for (n of c; track $index) {
                @if (n.out) {
                  <line [attr.x1]="n.in!.x" [attr.y1]="n.in!.y" [attr.x2]="n.out.x" [attr.y2]="n.out.y" stroke="#3b6cf6"
                        stroke-width="1" vector-effect="non-scaling-stroke" pointer-events="none" />
                }
                <rect [attr.x]="n.x - 4 / zoom.level()" [attr.y]="n.y - 4 / zoom.level()" pointer-events="none"
                      [attr.width]="8 / zoom.level()" [attr.height]="8 / zoom.level()" [attr.fill]="$first ? '#f08c00' : '#fff'"
                      stroke="#3b6cf6" stroke-width="1.5" vector-effect="non-scaling-stroke" />
              }
            }

            @if (marquee(); as m) {
              <rect [attr.x]="m.x" [attr.y]="m.y" [attr.width]="m.w" [attr.height]="m.h" fill="#3b6cf6" fill-opacity="0.08"
                    stroke="#3b6cf6" stroke-width="1" vector-effect="non-scaling-stroke" pointer-events="none" />
            }
          </svg>
        </div>

        @if (showHelp()) {
          <div class="help">
            <strong>Shortcuts</strong>
            <dl>
              <dt>V</dt><dd>Select and move shapes</dd>
              <dt>A</dt><dd>Edit nodes</dd>
              <dt>B</dt><dd>Shape builder</dd>
              <dt>C</dt><dd>Bezier curve (Enter finishes, Esc cancels)</dd>
              <dt>P</dt><dd>Pen</dd>
              <dt>L</dt><dd>Line</dd>
              <dt>R</dt><dd>Rectangle</dd>
              <dt>O</dt><dd>Ellipse</dd>
              <dt>E</dt><dd>Eraser</dd>
              <dt>X</dt><dd>Swap stroke and fill colors</dd>
              <dt>D</dt><dd>Default colors</dd>
              <dt>Ctrl+Z / Ctrl+Shift+Z</dt><dd>Undo / redo</dd>
              <dt>Ctrl+A</dt><dd>Select all shapes (or all nodes)</dd>
              <dt>Shift+click</dt><dd>Add to or remove from the selection</dd>
              <dt>Arrows</dt><dd>Nudge the selection (Shift: by 10)</dd>
              <dt>Alt+drag handle</dt><dd>Move one curve handle on its own</dd>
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
export class VectorEditorComponent implements OnInit , UnsavedWork{
  private api = inject(AssetService);
  private svgRef = viewChild.required<ElementRef<SVGSVGElement>>('svg');
  private zoomRef = viewChild.required(ZoomDirective);

  readonly W = W;
  readonly H = H;
  readonly tools: { id: Tool; label: string; key: string; icon: string }[] = [
    { id: 'select', label: 'Select', key: 'V', icon: 'pointer' },
    { id: 'node', label: 'Edit nodes', key: 'A', icon: 'node' },
    { id: 'builder', label: 'Shape builder', key: 'B', icon: 'builder' },
    { id: 'curve', label: 'Bezier curve', key: 'C', icon: 'curve' },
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
  readonly menus = ['Object', 'Selection', 'Settings'] as const;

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
    return this.selected().map(i => this.shapeD(shapes[i]));
  });

  /** Keys of the selected nodes, as made by `nodeKey`. */
  selectedNodes = signal<string[]>([]);
  /** Nodes of the selected shapes, with the handles of the selected ones. */
  readonly nodeViews = computed(() => {
    const shapes = this.shapes();
    const on = new Set(this.selectedNodes());
    return this.selected().flatMap(s => this.subsOf(shapes[s]).flatMap((sub, j) => sub.nodes.map((n, k) => {
      const key = nodeKey(s, j, k);
      const handles = on.has(key)
        ? (['in', 'out'] as const).flatMap(side => (n[side] ? [{ side, ...n[side]! }] : []))
        : [];
      return { key, x: n.x, y: n.y, on: on.has(key), handles };
    })));
  });

  /** Nodes placed so far with the curve tool. */
  curve = signal<PathNode[] | null>(null);
  private hover = signal<Point | null>(null);
  readonly curvePreview = computed(() => {
    const nodes = this.curve();
    if (!nodes) return '';
    const h = this.hover();
    return pathD([{ closed: false, nodes: h ? [...nodes, { ...h }] : nodes }]);
  });
  marquee = signal<{ x: number; y: number; w: number; h: number } | null>(null);
  private drag: Drag | null = null;

  stroke = signal('#1d2330');
  fill = signal('#ffd166');
  activeColor = signal<'primary' | 'secondary'>('primary');
  // Form fields bound with ngModel.
  useFill = false;
  width = 4;

  // --- drawing ---------------------------------------------------------------

  setTool(t: Tool) {
    this.endDrag();
    this.finishCurve();
    this.tool.set(t);
    if (!SELECTING.includes(t)) this.deselect();
    this.selectedNodes.set([]);
  }

  down(e: PointerEvent) {
    if (e.button !== 0 || this.drag || this.draft()) return;
    const tool = this.tool();
    const p = this.point(e);
    if (tool === 'builder') {
      // Clicks on shapes are handled by shapeDown; this is a click on empty canvas.
      if (e.target === this.svgRef().nativeElement) this.deselect();
      return;
    }
    if (tool === 'eraser') return;

    this.svgRef().nativeElement.setPointerCapture(e.pointerId);
    if (tool === 'select') return this.selectDown(e, p);
    if (tool === 'node') return this.nodeDown(e, p);
    if (tool === 'curve') return this.curveDown(p);

    this.draft.set({
      kind: tool as DrawTool,
      pts: [p, p],
      stroke: this.stroke(),
      fill: this.useFill && tool !== 'line' && tool !== 'pen' ? this.fill() : null,
      width: this.width,
    });
  }

  move(e: PointerEvent) {
    const p = this.point(e);
    if (this.curve()) this.hover.set(this.drag ? null : p);
    if (this.drag) return this.dragTo(e, p);
    const d = this.draft();
    if (!d) return;
    const pts = d.kind === 'pen' ? [...d.pts, p] : [d.pts[0], p];
    this.draft.set({ ...d, pts });
  }

  up() {
    if (this.drag) return this.endDrag();
    const d = this.draft();
    if (!d) return;
    this.draft.set(null);

    // A pen click with no movement still makes a dot.
    const shape = d.kind === 'pen' && d.pts.length === 1 ? { ...d, pts: [d.pts[0], d.pts[0]] } : d;
    this.commit([...this.shapes(), shape]);
  }

  shapeDown(e: PointerEvent, index: number) {
    if (e.button !== 0) return;
    if (this.tool() === 'eraser') {
      e.stopPropagation();
      this.commit(this.shapes().filter((_, i) => i !== index));
    } else if (this.tool() === 'builder') {
      e.stopPropagation();
      if (!this.region(this.shapes()[index])) {
        this.status.set('Only closed shapes can be combined');
        return;
      }
      this.toggleSelected(index);
    }
  }

  // --- select and node tools ---------------------------------------------------

  private toggleSelected(index: number) {
    this.selectedNodes.set([]);
    this.selected.update(sel =>
      sel.includes(index) ? sel.filter(i => i !== index) : [...sel, index].sort((a, b) => a - b),
    );
  }

  private selectDown(e: PointerEvent, p: Point) {
    const hit = (e.target as Element).getAttribute('data-hit');
    if (hit === null) {
      if (!e.shiftKey) this.deselect();
      this.drag = { type: 'marquee', from: p, add: e.shiftKey };
      return;
    }
    const index = +hit;
    if (e.shiftKey) return this.toggleSelected(index);
    if (!this.selected().includes(index)) this.selected.set([index]);
    this.drag = { type: 'shapes', from: p, before: this.shapes(), moved: false };
  }

  private nodeDown(e: PointerEvent, p: Point) {
    const el = e.target as Element;
    const handle = el.getAttribute('data-handle');
    if (handle) {
      const parts = handle.split(',');
      const side = parts.pop() as 'in' | 'out';
      const key = parts.join(',');
      const [s, j, k] = parseKey(key);
      const n = this.subsOf(this.shapes()[s])[j].nodes[k];
      this.drag = { type: 'handle', from: p, before: this.shapes(), moved: false, key, side, mirror: isSmooth(n) };
      return;
    }
    const key = el.getAttribute('data-node');
    if (key) {
      if (e.shiftKey) {
        this.selectedNodes.update(sel => (sel.includes(key) ? sel.filter(x => x !== key) : [...sel, key]));
        return;
      }
      if (!this.selectedNodes().includes(key)) this.selectedNodes.set([key]);
      this.drag = { type: 'nodes', from: p, before: this.shapes(), moved: false };
      return;
    }
    const hit = el.getAttribute('data-hit');
    if (hit !== null) {
      if (e.shiftKey) return this.toggleSelected(+hit);
      if (!this.selected().includes(+hit)) {
        this.selected.set([+hit]);
        this.selectedNodes.set([]);
      }
      return;
    }
    if (!e.shiftKey) this.selectedNodes.set([]);
    this.drag = { type: 'marquee', from: p, add: e.shiftKey };
  }

  private dragTo(e: PointerEvent, p: Point) {
    const g = this.drag!;
    if (g.type === 'curve') return this.pullHandles(g.index, p);
    if (g.type === 'marquee') {
      this.marquee.set({
        x: Math.min(g.from.x, p.x), y: Math.min(g.from.y, p.y),
        w: Math.abs(p.x - g.from.x), h: Math.abs(p.y - g.from.y),
      });
      return;
    }
    const dx = p.x - g.from.x;
    const dy = p.y - g.from.y;
    // A little slack, so a click that wobbles doesn't move anything.
    if (!g.moved && Math.hypot(dx, dy) * this.zoomRef().level() < 3) return;
    g.moved = true;

    if (g.type === 'shapes') {
      const picked = this.selected();
      this.shapes.set(g.before.map((s, i) => (picked.includes(i) ? translateShape(s, dx, dy) : s)));
    } else if (g.type === 'nodes') {
      this.shapes.set(this.mapNodes(g.before, this.selectedNodes(), n => moveNode(n, dx, dy)));
    } else {
      const { side, mirror } = g;
      const other = side === 'in' ? 'out' : 'in';
      this.shapes.set(this.mapNodes(g.before, [g.key], n => {
        const next: PathNode = { ...n, [side]: { x: n[side]!.x + dx, y: n[side]!.y + dy } };
        if (mirror && !e.altKey) {
          // Keep the node smooth: the other handle turns with this one but keeps its length.
          const h = next[side]!, o = n[other]!;
          const len = Math.hypot(h.x - n.x, h.y - n.y);
          const keep = Math.hypot(o.x - n.x, o.y - n.y);
          if (len) next[other] = { x: n.x - ((h.x - n.x) / len) * keep, y: n.y - ((h.y - n.y) / len) * keep };
        }
        return next;
      }));
    }
  }

  private endDrag() {
    const g = this.drag;
    this.drag = null;
    if (!g) return;
    if (g.type === 'marquee') {
      const m = this.marquee();
      this.marquee.set(null);
      if (m) this.selectWithin(m, g.add);
    } else if (g.type !== 'curve' && g.moved) {
      this.history.update(h => [...h, g.before].slice(-50));
      this.future.set([]);
    }
  }

  private selectWithin(m: { x: number; y: number; w: number; h: number }, add: boolean) {
    const inside = (p: Point) => p.x >= m.x && p.x <= m.x + m.w && p.y >= m.y && p.y <= m.y + m.h;
    if (this.tool() === 'node' && this.selected().length) {
      const found = this.nodeViews().filter(inside).map(n => n.key);
      this.selectedNodes.update(sel => [...new Set([...(add ? sel : []), ...found])]);
      return;
    }
    const found = this.shapes().flatMap((s, i) => {
      const pts = (flattenOpen(this.subsOf(s))).flat();
      return pts.length && pts.every(inside) ? [i] : [];
    });
    this.selected.update(sel => [...new Set([...(add ? sel : []), ...found])].sort((a, b) => a - b));
  }

  /** A shape's outline as nodes, whatever kind it is. */
  private subsOf(s: Shape): Subpath[] {
    switch (s.kind) {
      case 'bezier': return s.subs!;
      case 'path': return s.rings!.map(r => corners(r, true));
      case 'pen': return [corners(s.pts, false)];
      case 'line': return [corners(s.pts, false)];
      case 'rect': {
        const { x, y, w, h } = this.box(s);
        return [corners([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true)];
      }
      case 'ellipse': {
        const { x, y, w, h } = this.box(s);
        return [ellipseSubpath(x, y, w, h)];
      }
    }
  }

  /** Applies `fn` to the nodes named by `keys`. A shape touched this way becomes a bezier. */
  private mapNodes(shapes: Shape[], keys: string[], fn: (n: PathNode, sub: Subpath, i: number) => PathNode): Shape[] {
    const set = new Set(keys);
    const touched = new Set(keys.map(k => parseKey(k)[0]));
    return shapes.map((s, i) => {
      if (!touched.has(i)) return s;
      const subs = this.subsOf(s).map((sub, j) => ({
        closed: sub.closed,
        nodes: sub.nodes.map((n, k) => (set.has(nodeKey(i, j, k)) ? fn(n, sub, k) : n)),
      }));
      return asBezier(s, subs);
    });
  }

  setSmooth(smooth: boolean) {
    const keys = this.selectedNodes();
    if (!keys.length) return;
    this.edit(this.mapNodes(this.shapes(), keys, (n, sub, i) => (smooth ? smoothNode(sub, i) : { x: n.x, y: n.y })));
  }

  deleteNodes() {
    const set = new Set(this.selectedNodes());
    if (!set.size) return;
    const touched = new Set([...set].map(k => parseKey(k)[0]));
    const kept: number[] = [];
    const next = this.shapes().flatMap((s, i) => {
      let out = s;
      if (touched.has(i)) {
        const subs = this.subsOf(s)
          .map((sub, j) => ({ closed: sub.closed, nodes: sub.nodes.filter((_, k) => !set.has(nodeKey(i, j, k))) }))
          .filter(sub => sub.nodes.length >= 2);
        if (!subs.length) return [];
        out = asBezier(s, subs);
      }
      kept.push(i);
      return [out];
    });
    const selected = this.selected().flatMap(i => (kept.includes(i) ? [kept.indexOf(i)] : []));
    this.commit(next);
    this.selected.set(selected);
  }

  private nudge(dx: number, dy: number) {
    const keys = this.selectedNodes();
    if (this.tool() === 'node') {
      if (keys.length) this.edit(this.mapNodes(this.shapes(), keys, n => moveNode(n, dx, dy)));
      return;
    }
    const picked = this.selected();
    this.edit(this.shapes().map((s, i) => (picked.includes(i) ? translateShape(s, dx, dy) : s)));
  }

  shapeD(s: Shape): string {
    return pathD(this.subsOf(s));
  }

  bezierD(s: Shape): string {
    return pathD(s.subs!);
  }

  /** At least 12 screen pixels wide, however thin the stroke or far out the zoom. */
  hitWidth(s: Shape, zoom: number) {
    return Math.max(s.width, 12 / zoom);
  }

  // --- curve tool --------------------------------------------------------------

  private curveDown(p: Point) {
    const nodes = this.curve() ?? [];
    const near = (q: Point) => Math.hypot(q.x - p.x, q.y - p.y) * this.zoomRef().level() < 8;
    if (nodes.length >= 2 && near(nodes[0])) return this.finishCurve(true);
    // Clicking the last point again (or double-clicking) ends an open curve.
    if (nodes.length >= 2 && near(nodes[nodes.length - 1])) return this.finishCurve();
    this.curve.set([...nodes, { x: p.x, y: p.y }]);
    this.hover.set(null);
    this.drag = { type: 'curve', from: p, index: nodes.length };
  }

  private pullHandles(index: number, p: Point) {
    this.curve.update(nodes => nodes!.map((n, i) => {
      if (i !== index) return n;
      if (Math.hypot(p.x - n.x, p.y - n.y) * this.zoomRef().level() < 3) return { x: n.x, y: n.y };
      return { x: n.x, y: n.y, out: { x: p.x, y: p.y }, in: { x: 2 * n.x - p.x, y: 2 * n.y - p.y } };
    }));
  }

  /** Turns the points placed so far into a shape. A single point is dropped. */
  private finishCurve(closed = false) {
    const nodes = this.curve();
    this.cancelCurve();
    if (!nodes || nodes.length < 2) return;
    this.commit([...this.shapes(), {
      kind: 'bezier', pts: [], subs: [{ closed, nodes }],
      stroke: this.stroke(), fill: this.useFill ? this.fill() : null, width: this.width,
    }]);
  }

  private cancelCurve() {
    this.curve.set(null);
    this.hover.set(null);
    if (this.drag?.type === 'curve') this.drag = null;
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
      case 'bezier':
        return flatten(s.subs!);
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
    if (picked.some(i => !this.region(shapes[i]))) {
      this.status.set('Only closed shapes can be combined');
      return;
    }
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
    if (this.tool() === 'node' && this.selected().length) {
      this.selectedNodes.set(this.nodeViews().map(n => n.key));
      return;
    }
    if (!SELECTING.includes(this.tool())) this.setTool('select');
    const all = this.tool() !== 'builder';
    this.selected.set(this.shapes().flatMap((s, i) => (all || this.region(s) ? [i] : [])));
  }

  deselect() {
    this.selected.set([]);
    this.selectedNodes.set([]);
  }

  deleteSelection() {
    const picked = this.selected();
    if (picked.length) this.commit(this.shapes().filter((_, i) => !picked.includes(i)));
  }

  // --- history -----------------------------------------------------------------

  /** An undoable change that adds, removes or reorders shapes or nodes. */
  private commit(next: Shape[]) {
    this.edit(next);
    this.deselect(); // indices no longer match
  }

  /** An undoable change that leaves every shape and node where it was in its list. */
  private edit(next: Shape[]) {
    this.history.update(h => [...h, this.shapes()].slice(-50));
    this.future.set([]);
    this.shapes.set(next);
  }

  undo() {
    this.endDrag();
    // While a curve is being drawn, undo takes back its last point.
    const c = this.curve();
    if (c) {
      if (c.length > 1) this.curve.set(c.slice(0, -1)); else this.cancelCurve();
      return;
    }
    const h = this.history();
    if (h.length === 0) return;
    this.deselect();
    this.future.update(f => [...f, this.shapes()]);
    this.shapes.set(h[h.length - 1]);
    this.history.set(h.slice(0, -1));
  }

  redo() {
    if (this.drag || this.curve()) return;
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
    this.cancelCurve();
    this.drag = null;
    this.marquee.set(null);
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
        if (this.curve()) { e.preventDefault(); this.undo(); }
        else if (this.drag) e.preventDefault();
        else if (this.tool() === 'node' && this.selectedNodes().length) { e.preventDefault(); this.deleteNodes(); }
        else if (this.selected().length) { e.preventDefault(); this.deleteSelection(); }
        break;
      case 'enter':
        if (this.curve()) { e.preventDefault(); this.finishCurve(); }
        break;
      case 'arrowleft':
      case 'arrowright':
      case 'arrowup':
      case 'arrowdown': {
        if (this.drag || !this.selected().length || !['select', 'node'].includes(this.tool())) break;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        this.nudge(k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0, k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0);
        break;
      }
      case 'escape': this.closeMenu(); this.cancelCurve(); this.deselect(); break;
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
        case 'bezier':
          return `  <path data-kind="bezier" d="${this.bezierD(s)}" fill-rule="evenodd" ${common} />`;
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
          if (el.getAttribute('data-kind') === 'bezier') {
            const subs = parsePathD(d);
            if (subs.length) out.push({ kind: 'bezier', pts: [], subs, ...style });
          } else if (d.includes('Z')) {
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
        this.markSaved();
        this.status.set(`Opened “${asset.name}”`);
      },
      error: err => this.status.set(`Open failed: ${err.message}`),
    });
  }

  // --- export ----------------------------------------------------------------

  /** SVG as-is, then raster formats (the browser draws the SVG; BMP/GIF are finished by the server). */
  readonly exportFormats: ExportFormat[] = [{ id: 'svg', label: 'SVG' }, ...IMAGE_EXPORTS];
  scale = signal(1);
  serverFormats = signal<string[] | null>(null);

  ngOnInit() {
    this.markSaved();
    this.api.converters().subscribe({
      next: c => this.serverFormats.set(c.image?.formats ?? []),
      error: () => this.serverFormats.set([]),
    });
  }

  async exportAs(format: string) {
    this.finishCurve();
    const base = safeFileName(this.current()?.name || 'drawing');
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

  async save(saveAs = false): Promise<boolean> {
    this.finishCurve();
    const target = await saveTarget(this.current(), saveAs);
    if (!target) return false;
    try {
      const svg = this.toSvg();
      const blob = new Blob([svg], { type: 'image/svg+xml' });
      const asset = await firstValueFrom(this.api.save({ ...target, kind: 'vector', blob, filename: 'asset.svg' }));
      this.current.set(asset);
      this.markSaved(svg);
      this.status.set(`Saved “${asset.name}”`);
      return true;
    } catch (err) {
      this.status.set(`Save failed: ${await describeError(err)}`);
      return false;
    }
  }

  // --- unsaved changes -------------------------------------------------------

  /** The drawing as last saved, opened or started. */
  private savedSvg = '';
  private detached = false;

  private markSaved(svg = this.toSvg()) {
    this.savedSvg = svg;
    this.detached = false;
  }

  hasUnsavedChanges(): boolean {
    if ((this.curve()?.length ?? 0) > 1) return true;
    return this.detached ? this.shapes().length > 0 : this.toSvg() !== this.savedSvg;
  }

  newDoc() {
    this.current.set(null);
    this.reset([]);
    this.markSaved();
    this.status.set('New drawing');
  }

  onDeleted(id: string) {
    if (this.current()?.id === id) {
      this.current.set(null);
      this.detached = true; // the only saved copy is gone
    }
    this.status.set('Deleted');
  }
}
