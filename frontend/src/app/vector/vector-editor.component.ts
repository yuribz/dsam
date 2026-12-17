import { Component, ElementRef, HostListener, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AssetService } from '../core/asset.service';
import { EditorDocument } from '../core/editor-document';
import { IMAGE_EXPORTS } from '../core/export-formats';
import { exportImage, rasterizeSvg } from '../core/image-export';
import { UndoHistory } from '../core/history';
import { CanvasColor } from '../core/canvas-color';
import {
  LayerStack, activeLayer, addLayer, moveLayer, removeLayer, singleLayer, toggleLayer, withContent,
} from '../core/layers';
import { measure } from '../core/memory';
import { isTyping, toolForKey } from '../core/keyboard';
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
import { BooleanOp, Point } from './boolean';
import { PathNode, smoothNode } from './path';
import { deleteNodes, dragHandle, insertNode, isSmooth, mapNodes, moveNode, nodeKey, nodeViewsOf, parseNodeKey } from './node-editing';
import {
  CANVAS_HEIGHT, CANVAS_WIDTH, DrawTool, Shape, boundingBox, combineShapes, flattenOpen, outlineOf, rectBetween,
  regionOf, translateShape,
} from './shape';
import { curvePathD, layersToSvg, outlinePathD, penPathD, ringsPathD, svgToLayers } from './svg-format';
import { ARROW_DIRECTIONS, SELECTING, Tool, VECTOR_SHORTCUTS, booleanOps, tools } from './vector-tools';

/** A pointer drag in progress with the select, node or curve tool. */
type Drag =
  | { type: 'shapes'; from: Point; before: Shape[]; moved: boolean }
  | { type: 'nodes'; from: Point; before: Shape[]; moved: boolean }
  | { type: 'handle'; from: Point; before: Shape[]; moved: boolean; key: string; side: 'in' | 'out'; mirror: boolean }
  | { type: 'marquee'; from: Point; add: boolean }
  | { type: 'curve'; from: Point; index: number };

@Component({
  selector: 'app-vector-editor',
  imports: [
    FormsModule, EditorFrameComponent, FileMenuComponent, MenuComponent, ColorBarComponent, IconComponent,
    ZoomDirective, ToolboxComponent, ShortcutHelpComponent, CanvasColorComponent, LayersPanelComponent,
  ],
  templateUrl: './vector-editor.component.html',
  styleUrl: './vector-editor.component.css',
})
export class VectorEditorComponent implements OnInit, UnsavedWork {
  private api = inject(AssetService);
  private svgRef = viewChild.required<ElementRef<SVGSVGElement>>('svg');
  private zoomRef = viewChild.required(ZoomDirective);

  // --- state -----------------------------------------------------------------

  readonly tools = tools;
  readonly booleanOps = booleanOps;
  readonly shortcuts = VECTOR_SHORTCUTS;
  readonly canvasWidth = CANVAS_WIDTH;
  readonly canvasHeight = CANVAS_HEIGHT;
  readonly boundingBox = boundingBox;
  readonly penPathD = penPathD;
  readonly ringsPathD = ringsPathD;
  readonly outlinePathD = outlinePathD;
  readonly menus = new MenuState();

  tool = signal<Tool>('pen');
  readonly toolLabel = computed(() => this.tools.find(t => t.id === this.tool())?.label ?? '');
  showHelp = signal(false);

  readonly canvasColor = new CanvasColor('vector');
  stack = signal(singleLayer<Shape[]>([]));
  /** The shapes of the layer being edited. Selection, tools and hit-testing only see these. */
  readonly shapes = computed(() => activeLayer(this.stack()).content);
  readonly layerVisible = computed(() => activeLayer(this.stack()).visible);
  /** The visible layers drawn under and over the active one. */
  readonly otherLayers = computed(() => {
    const { layers, activeId } = this.stack();
    const active = layers.findIndex(l => l.id === activeId);
    return {
      below: layers.slice(0, active).filter(l => l.visible),
      above: layers.slice(active + 1).filter(l => l.visible),
    };
  });
  /** Indices into `shapes`, lowest first. */
  selected = signal<number[]>([]);
  /** Keys of the selected nodes, as made by `nodeKey`. */
  selectedNodes = signal<string[]>([]);
  /** Shape being dragged out right now. */
  private draft = signal<Shape | null>(null);
  /** Nodes placed so far with the curve tool. */
  curve = signal<PathNode[] | null>(null);
  private hover = signal<Point | null>(null);
  marquee = signal<{ x: number; y: number; w: number; h: number } | null>(null);
  private drag: Drag | null = null;

  stroke = signal('#1d2330');
  fill = signal('#ffd166');
  activeColor = signal<'primary' | 'secondary'>('primary');
  // Form fields bound with ngModel.
  useFill = false;
  width = 4;

  /** What the user sees: committed shapes plus the one being drawn. */
  readonly drawn = computed(() => {
    const draft = this.draft();
    return draft ? [...this.shapes(), draft] : this.shapes();
  });
  readonly outlines = computed(() => {
    const shapes = this.shapes();
    return this.selected().map(i => outlinePathD(shapes[i]));
  });
  /** Nodes of the selected shapes, with the handles of the selected ones. */
  readonly nodeViews = computed(() => nodeViewsOf(this.shapes(), this.selected(), this.selectedNodes()));
  readonly curvePreview = computed(() => {
    const nodes = this.curve();
    return nodes ? curvePathD(nodes, this.hover()) : '';
  });

  // --- pointer input ------------------------------------------------------------

  /** Switches tool, finishing any drag or curve in progress. Some tools keep the selection. */
  setTool(next: Tool) {
    this.endDrag();
    this.finishCurve();
    this.tool.set(next);
    if (!SELECTING.includes(next)) this.deselect();
    this.selectedNodes.set([]);
  }

  down(e: PointerEvent) {
    if (e.button !== 0 || this.drag || this.draft() || !this.canDraw()) return;
    const tool = this.tool();
    const point = this.canvasPoint(e);
    if (tool === 'builder') {
      // Clicks on shapes are handled by shapeDown; this is a click on empty canvas.
      if (e.target === this.svgRef().nativeElement) this.deselect();
      return;
    }
    if (tool === 'eraser') return;

    this.svgRef().nativeElement.setPointerCapture(e.pointerId);
    if (tool === 'select') return this.selectDown(e, point);
    if (tool === 'node') return this.nodeDown(e, point);
    if (tool === 'curve') return this.curveDown(point);

    this.draft.set({
      kind: tool as DrawTool,
      pts: [point, point],
      stroke: this.stroke(),
      fill: this.useFill && tool !== 'line' && tool !== 'pen' ? this.fill() : null,
      width: this.width,
    });
  }

  move(e: PointerEvent) {
    const point = this.canvasPoint(e);
    if (this.curve()) this.hover.set(this.drag ? null : point);
    if (this.drag) return this.dragTo(e, point);
    const draft = this.draft();
    if (!draft) return;
    const pts = draft.kind === 'pen' ? [...draft.pts, point] : [draft.pts[0], point];
    this.draft.set({ ...draft, pts });
  }

  up() {
    if (this.drag) return this.endDrag();
    const draft = this.draft();
    if (!draft) return;
    this.draft.set(null);

    // A pen click with no movement still makes a dot.
    const shape = draft.kind === 'pen' && draft.pts.length === 1 ? { ...draft, pts: [draft.pts[0], draft.pts[0]] } : draft;
    this.commit([...this.shapes(), shape]);
  }

  shapeDown(e: PointerEvent, index: number) {
    if (e.button !== 0) return;
    if (this.tool() === 'eraser') {
      e.stopPropagation();
      this.commit(this.shapes().filter((_, i) => i !== index));
    } else if (this.tool() === 'builder') {
      e.stopPropagation();
      if (!regionOf(this.shapes()[index])) {
        this.doc.status.set('Only closed shapes can be combined');
        return;
      }
      this.toggleSelected(index);
    }
  }

  private dragTo(e: PointerEvent, point: Point) {
    const drag = this.drag!;
    if (drag.type === 'curve') return this.pullHandles(drag.index, point);
    if (drag.type === 'marquee') return this.marquee.set(rectBetween(drag.from, point));
    const dx = point.x - drag.from.x;
    const dy = point.y - drag.from.y;
    // A little slack, so a click that wobbles doesn't move anything.
    if (!drag.moved && Math.hypot(dx, dy) * this.zoomRef().level() < 3) return;
    drag.moved = true;

    if (drag.type === 'shapes') {
      const picked = this.selected();
      this.setShapes(drag.before.map((shape, i) => (picked.includes(i) ? translateShape(shape, dx, dy) : shape)));
    } else if (drag.type === 'nodes') {
      this.setShapes(mapNodes(drag.before, this.selectedNodes(), node => moveNode(node, dx, dy)));
    } else {
      // A smooth node keeps its handles in line, unless Alt frees this one handle.
      const keepSmooth = drag.mirror && !e.altKey;
      this.setShapes(mapNodes(drag.before, [drag.key], node => dragHandle(node, drag.side, dx, dy, keepSmooth)));
    }
  }

  private endDrag() {
    const drag = this.drag;
    this.drag = null;
    if (!drag) return;
    if (drag.type === 'marquee') {
      const box = this.marquee();
      this.marquee.set(null);
      if (box) this.selectWithin(box, drag.add);
    } else if (drag.type !== 'curve' && drag.moved) {
      this.history.record(withContent(this.stack(), drag.before));
    }
  }

  /** Converts a pointer event to canvas coordinates, whatever the zoom. */
  private canvasPoint(e: PointerEvent): Point {
    const rect = this.svgRef().nativeElement.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * CANVAS_WIDTH) / rect.width,
      y: ((e.clientY - rect.top) * CANVAS_HEIGHT) / rect.height,
    };
  }

  // --- select and node tools ----------------------------------------------------

  private toggleSelected(index: number) {
    this.selectedNodes.set([]);
    this.selected.update(sel =>
      sel.includes(index) ? sel.filter(i => i !== index) : [...sel, index].sort((a, b) => a - b),
    );
  }

  private selectDown(e: PointerEvent, point: Point) {
    const hit = (e.target as Element).getAttribute('data-hit');
    if (hit === null) {
      if (!e.shiftKey) this.deselect();
      this.drag = { type: 'marquee', from: point, add: e.shiftKey };
      return;
    }
    const index = +hit;
    if (e.shiftKey) return this.toggleSelected(index);
    if (!this.selected().includes(index)) this.selected.set([index]);
    this.drag = { type: 'shapes', from: point, before: this.shapes(), moved: false };
  }

  private nodeDown(e: PointerEvent, point: Point) {
    const el = e.target as Element;
    const handle = el.getAttribute('data-handle');
    if (handle) {
      const parts = handle.split(',');
      const side = parts.pop() as 'in' | 'out';
      const key = parts.join(',');
      const [s, j, k] = parseNodeKey(key);
      const node = outlineOf(this.shapes()[s])[j].nodes[k];
      this.drag = { type: 'handle', from: point, before: this.shapes(), moved: false, key, side, mirror: isSmooth(node) };
      return;
    }
    const key = el.getAttribute('data-node');
    if (key) {
      if (e.shiftKey) {
        this.selectedNodes.update(sel => (sel.includes(key) ? sel.filter(x => x !== key) : [...sel, key]));
        return;
      }
      if (!this.selectedNodes().includes(key)) this.selectedNodes.set([key]);
      this.drag = { type: 'nodes', from: point, before: this.shapes(), moved: false };
      return;
    }
    const hit = el.getAttribute('data-hit');
    if (hit !== null) {
      if (e.shiftKey) return this.toggleSelected(+hit);
      if (!this.selected().includes(+hit)) {
        this.selected.set([+hit]);
        this.selectedNodes.set([]);
      } else {
        this.insertNodeAt(+hit, point);
      }
      return;
    }
    if (!e.shiftKey) this.selectedNodes.set([]);
    this.drag = { type: 'marquee', from: point, add: e.shiftKey };
  }

  /** Adds a node where the outline was clicked, ready to drag. A click inside a fill adds nothing. */
  private insertNodeAt(index: number, point: Point) {
    const tolerance = this.hitWidth(this.shapes()[index], this.zoomRef().level()) / 2;
    const result = insertNode(this.shapes(), index, point, tolerance);
    if (!result) return;
    this.edit(result.shapes);
    this.selectedNodes.set([result.key]);
    this.drag = { type: 'nodes', from: point, before: result.shapes, moved: false };
  }

  /** Selects what lies inside the marquee: whole shapes, or nodes while editing nodes. */
  private selectWithin(box: { x: number; y: number; w: number; h: number }, add: boolean) {
    const inside = (p: Point) => p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;
    if (this.tool() === 'node' && this.selected().length) {
      const found = this.nodeViews().filter(inside).map(n => n.key);
      this.selectedNodes.update(sel => [...new Set([...(add ? sel : []), ...found])]);
      return;
    }
    const found = this.shapes().flatMap((shape, i) => {
      const pts = flattenOpen(outlineOf(shape)).flat();
      return pts.length && pts.every(inside) ? [i] : [];
    });
    this.selected.update(sel => [...new Set([...(add ? sel : []), ...found])].sort((a, b) => a - b));
  }

  selectAll() {
    if (this.tool() === 'node' && this.selected().length) {
      this.selectedNodes.set(this.nodeViews().map(n => n.key));
      return;
    }
    if (!this.canDraw()) return;
    if (!SELECTING.includes(this.tool())) this.setTool('select');
    const all = this.tool() !== 'builder';
    this.selected.set(this.shapes().flatMap((shape, i) => (all || regionOf(shape) ? [i] : [])));
  }

  deselect() {
    this.selected.set([]);
    this.selectedNodes.set([]);
  }

  deleteSelection() {
    const picked = this.selected();
    if (picked.length) this.commit(this.shapes().filter((_, i) => !picked.includes(i)));
  }

  setSmooth(smooth: boolean) {
    const keys = this.selectedNodes();
    if (!keys.length) return;
    this.edit(mapNodes(this.shapes(), keys, (node, sub, i) => (smooth ? smoothNode(sub, i) : { x: node.x, y: node.y })));
  }

  deleteSelectedNodes() {
    const keys = this.selectedNodes();
    if (!keys.length) return;
    const result = deleteNodes(this.shapes(), keys);
    // Selected shapes keep their selection under their new index.
    const selection = this.selected().flatMap(i => (result.keptIndices.includes(i) ? [result.keptIndices.indexOf(i)] : []));
    this.commit(result.shapes);
    this.selected.set(selection);
  }

  private nudge(dx: number, dy: number) {
    const keys = this.selectedNodes();
    if (this.tool() === 'node') {
      if (keys.length) this.edit(mapNodes(this.shapes(), keys, node => moveNode(node, dx, dy)));
      return;
    }
    const picked = this.selected();
    this.edit(this.shapes().map((shape, i) => (picked.includes(i) ? translateShape(shape, dx, dy) : shape)));
  }

  /** At least 12 screen pixels wide, however thin the stroke or far out the zoom. */
  hitWidth(shape: Shape, zoom: number) {
    return Math.max(shape.width, 12 / zoom);
  }

  /** In the builder, clicking anywhere inside a shape picks it, even if it has no fill. */
  hitArea() {
    return this.tool() === 'builder' ? 'all' : null;
  }

  clickable(index: number) {
    const tool = this.tool();
    return (tool === 'eraser' || tool === 'builder') && index < this.shapes().length ? '' : null;
  }

  // --- curve tool ---------------------------------------------------------------

  private curveDown(point: Point) {
    const nodes = this.curve() ?? [];
    const near = (q: Point) => Math.hypot(q.x - point.x, q.y - point.y) * this.zoomRef().level() < 8;
    if (nodes.length >= 2 && near(nodes[0])) return this.finishCurve(true);
    // Clicking the last point again (or double-clicking) ends an open curve.
    if (nodes.length >= 2 && near(nodes[nodes.length - 1])) return this.finishCurve();
    this.curve.set([...nodes, { x: point.x, y: point.y }]);
    this.hover.set(null);
    this.drag = { type: 'curve', from: point, index: nodes.length };
  }

  /** Drags out the handles of the curve point being placed; they mirror through the point. */
  private pullHandles(index: number, point: Point) {
    this.curve.update(nodes => nodes!.map((node, i) => {
      if (i !== index) return node;
      if (Math.hypot(point.x - node.x, point.y - node.y) * this.zoomRef().level() < 3) return { x: node.x, y: node.y };
      return { x: node.x, y: node.y, out: { x: point.x, y: point.y }, in: { x: 2 * node.x - point.x, y: 2 * node.y - point.y } };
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

  // --- shape builder ------------------------------------------------------------

  /** Replaces the selected shapes with their combination, styled like the lowest one. */
  combine(op: BooleanOp) {
    const picked = this.selected();
    if (picked.length < 2) return;
    const shapes = this.shapes();
    if (picked.some(i => !regionOf(shapes[i]))) {
      this.doc.status.set('Only closed shapes can be combined');
      return;
    }
    const next = combineShapes(shapes, picked, op);
    if (!next) {
      this.doc.status.set('Nothing would be left, so the shapes were kept');
      return;
    }
    this.commit(next);
    this.selected.set([picked[0]]);
    this.doc.status.set(`${this.booleanOps.find(o => o.id === op)!.label} done`);
  }

  // --- history ------------------------------------------------------------------

  readonly history = new UndoHistory<LayerStack<Shape[]>>(50);

  /** Replaces the active layer's shapes without an undo step, e.g. while a drag is under way. */
  private setShapes(next: Shape[]) {
    this.stack.set(withContent(this.stack(), next));
  }

  /** An undoable change that adds, removes or reorders shapes or nodes. */
  private commit(next: Shape[]) {
    this.edit(next);
    this.deselect(); // indices no longer match
  }

  /** An undoable change that leaves every shape and node where it was in its list. */
  private edit(next: Shape[]) {
    this.history.record(this.stack());
    this.setShapes(next);
  }

  undo() {
    this.endDrag();
    // While a curve is being drawn, undo takes back its last point.
    const nodes = this.curve();
    if (nodes) {
      if (nodes.length > 1) this.curve.set(nodes.slice(0, -1)); else this.cancelCurve();
      return;
    }
    const previous = this.history.undo(this.stack());
    if (!previous) return;
    this.deselect();
    this.stack.set(previous);
  }

  redo() {
    if (this.drag || this.curve()) return;
    const next = this.history.redo(this.stack());
    if (!next) return;
    this.deselect();
    this.stack.set(next);
  }

  /** Erases the active layer. */
  clear() {
    if (this.canDraw()) this.commit([]);
  }

  // --- layers -------------------------------------------------------------------

  selectLayer(id: number) {
    if (id === this.stack().activeId) return;
    this.finishWork();
    this.stack.update(stack => ({ ...stack, activeId: id }));
  }

  addLayer() {
    this.restack(stack => addLayer(stack, []));
  }

  removeLayer(id: number) {
    this.restack(stack => removeLayer(stack, id));
  }

  toggleLayer(id: number) {
    this.restack(stack => toggleLayer(stack, id));
  }

  moveLayer(id: number, by: 1 | -1) {
    this.restack(stack => moveLayer(stack, id, by));
  }

  /** Applies a change to the layers as one undoable step. */
  private restack(change: (stack: LayerStack<Shape[]>) => LayerStack<Shape[]>) {
    this.finishWork();
    const next = change(this.stack());
    if (next === this.stack()) return;
    this.history.record(this.stack());
    this.stack.set(next);
  }

  /** Puts down whatever is half-done on the active layer, before another layer takes over. */
  private finishWork() {
    this.up();
    this.finishCurve();
    this.deselect();
  }

  /** False (with a message) while the active layer is hidden. */
  private canDraw(): boolean {
    if (this.layerVisible()) return true;
    this.doc.status.set('This layer is hidden. Show it, or pick another layer, to draw.');
    return false;
  }

  /** Swaps in a whole drawing, forgetting selection and history. */
  private reset(stack: LayerStack<Shape[]>) {
    this.cancelCurve();
    this.drag = null;
    this.draft.set(null);
    this.marquee.set(null);
    this.deselect();
    this.stack.set(stack);
    this.history.clear();
  }

  // --- keyboard -----------------------------------------------------------------

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (isTyping(e.target)) return;
    const key = e.key.toLowerCase();

    if (e.ctrlKey || e.metaKey) {
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.redo(); else this.undo();
      } else if (key === 'y') {
        e.preventDefault();
        this.redo();
      } else if (key === 'a') {
        e.preventDefault();
        this.selectAll();
      }
      return;
    }

    const tool = toolForKey(this.tools, key);
    if (tool) return this.setTool(tool.id);

    switch (key) {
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
        else if (this.tool() === 'node' && this.selectedNodes().length) { e.preventDefault(); this.deleteSelectedNodes(); }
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
        const [dx, dy] = ARROW_DIRECTIONS[key];
        const step = e.shiftKey ? 10 : 1;
        this.nudge(dx * step, dy * step);
        break;
      }
      case 'escape': this.menus.close(); this.cancelCurve(); this.deselect(); break;
      case '?': this.showHelp.set(!this.showHelp()); break;
    }
  }

  // --- file: open, save, export ---------------------------------------------------

  /** Pixel scale of raster exports (PNG, JPEG, ...). SVG is resolution-independent. */
  scale = signal(1);

  /** The drawing as SVG text, hidden layers included: this is what gets saved. */
  private svgText(): string {
    return layersToSvg(this.stack(), CANVAS_WIDTH, CANVAS_HEIGHT);
  }

  /** The drawing as it looks, without hidden layers: this is what gets exported. */
  private exportText(): string {
    const visible = this.stack().layers.filter(layer => layer.visible);
    return layersToSvg(visible.length ? { ...this.stack(), layers: visible } : singleLayer([]), CANVAS_WIDTH, CANVAS_HEIGHT);
  }

  /** The drawing's file life cycle. Its snapshot is the drawing as SVG text. */
  readonly doc = new EditorDocument<string>({
    kind: 'vector',
    convertKind: 'image',
    // SVG as is, then raster formats: the browser draws the SVG, the server finishes BMP/GIF.
    exportFormats: [{ id: 'svg', label: 'SVG' }, ...IMAGE_EXPORTS],
    untitledName: 'drawing',
    newLabel: 'New drawing',
    saveFileName: 'asset.svg',
    load: async blob => this.reset(svgToLayers(await blob.text())),
    encode: async () => new Blob([this.svgText()], { type: 'image/svg+xml' }),
    exportFile: async format => format === 'svg'
      ? new Blob([this.exportText()], { type: 'image/svg+xml' })
      : exportImage(this.api, await rasterizeSvg(this.exportText(), CANVAS_WIDTH, CANVAS_HEIGHT, this.scale()), format),
    clear: () => this.reset(singleLayer([])),
    snapshot: () => this.svgText(),
    isUnchanged: (saved, now) => saved === now,
    isEmpty: () => this.stack().layers.every(layer => layer.content.length === 0),
    memoryUsage: () => measure(
      this.stack().layers.flatMap(l => l.content),
      this.history.entries().flatMap(stack => stack.layers.flatMap(l => l.content)),
      shapeBytes,
    ),
    finishPendingWork: () => this.finishCurve(),
    hasPendingWork: () => (this.curve()?.length ?? 0) > 1,
  });

  ngOnInit() {
    this.doc.markSaved();
  }

  hasUnsavedChanges() {
    return this.doc.hasUnsavedChanges();
  }

  save() {
    return this.doc.save();
  }
}

/** A shape's approximate size in memory: its JSON, at two bytes a character. */
function shapeBytes(shape: Shape): number {
  return JSON.stringify(shape).length * 2;
}
