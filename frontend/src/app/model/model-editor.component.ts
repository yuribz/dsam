import {
  AfterViewInit, Component, ElementRef, HostListener, NgZone, OnDestroy, OnInit, inject, signal, viewChild,
} from '@angular/core';
import { Asset, AssetService } from '../core/asset.service';
import { downloadBlob, safeFileName } from '../core/download';
import { describeError } from '../core/errors';
import { EditorFrameComponent } from '../shared/editor-frame.component';
import { ExportFormat, ExportMenuComponent } from '../shared/export-menu.component';
import { Mode, ModelScene, Primitive, SelectionInfo, TransformGroup } from './model-scene';

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

/** Formats the editor can write. glb/gltf are made in the browser; the rest by the server. */
const EXPORTS: ExportFormat[] = [
  { id: 'glb', label: 'GLB', server: false },
  { id: 'gltf', label: 'glTF', server: false },
  { id: 'fbx', label: 'FBX', server: true },
  { id: 'obj', label: 'OBJ', server: true },
  { id: 'stl', label: 'STL', server: true },
  { id: 'ply', label: 'PLY', server: true },
  { id: 'dae', label: 'Collada', server: true },
];

@Component({
  selector: 'app-model-editor',
  imports: [EditorFrameComponent, ExportMenuComponent],
  template: `
    <app-editor-frame
      [kind]="'model'"
      [current]="current()"
      [status]="status()"
      (save)="save($event)"
      (newDoc)="newDoc()"
      (open)="openAsset($event)"
      (deleted)="onDeleted($event)"
      (nameChange)="docName.set($event)">

      <app-export-menu bar [formats]="exports" [serverFormats]="serverFormats()" (exportAs)="exportAs($event)" />

      <div tools class="row">
        <button (click)="add('box')">+ Cube</button>
        <button (click)="add('sphere')">+ Sphere</button>
        <button (click)="add('cylinder')">+ Cylinder</button>
        <button (click)="add('cone')">+ Cone</button>
        <button (click)="add('torus')">+ Torus</button>
        <span class="sep"></span>
        <button [class.on]="mode() === 'translate'" (click)="setMode('translate')" title="W">Move</button>
        <button [class.on]="mode() === 'rotate'" (click)="setMode('rotate')" title="E">Rotate</button>
        <button [class.on]="mode() === 'scale'" (click)="setMode('scale')" title="R">Scale</button>
        <span class="sep"></span>
        <label>Color
          <input type="color" [value]="color()" (input)="setColor($any($event.target).value)" />
        </label>
        <button (click)="scene.copy()" [disabled]="!info() || info()!.kind === 'light'" title="Ctrl+C">Copy</button>
        <button (click)="scene.paste()" title="Ctrl+V">Paste</button>
        <button (click)="scene.duplicate()" [disabled]="!info() || info()!.kind === 'light'" title="Ctrl+D">Duplicate</button>
        <button class="danger" (click)="scene.deleteSelected()" [disabled]="!info()" title="Delete">Delete</button>
      </div>

      <div class="fill">
        <div #host class="viewport"></div>

        <aside class="side">
          <section>
            <h4>Lights <span class="muted">preview only</span></h4>
            <label><input type="checkbox" [checked]="ambient()" (change)="setAmbient($any($event.target).checked)" /> Ambient light</label>
            <label><input type="checkbox" [checked]="sun()" (change)="setSun($any($event.target).checked)" /> Sun</label>
            <label><input type="checkbox" [checked]="shadows()" (change)="setShadows($any($event.target).checked)" /> Shadows</label>
            <button (click)="addLight()">+ Point light</button>
          </section>

          <section>
            @if (info(); as i) {
              <h4>{{ i.kind === 'light' ? 'Light' : 'Object' }}</h4>
              <input class="name-input" [value]="i.name" (change)="scene.setName($any($event.target).value)" />

              @for (g of groups; track g.id) {
                <div class="vec3">
                  <span class="vec-label">{{ g.label }}</span>
                  @for (axis of axes; track axis) {
                    <input type="number" [step]="g.step" [value]="i[g.id][axis]"
                           [title]="'XYZ'[axis]"
                           (change)="setTransform(g.id, axis, $any($event.target).value)" />
                  }
                </div>
              }
              <label class="small"><input type="checkbox" [checked]="uniform()" (change)="uniform.set($any($event.target).checked)" /> Keep scale proportional</label>

              @if (i.intensity !== null) {
                <label class="small">Intensity
                  <input type="range" min="0" max="200" step="1" [value]="i.intensity"
                         (input)="scene.setIntensity(+$any($event.target).value)" />
                  {{ i.intensity }}
                </label>
              }
            } @else {
              <h4>Properties</h4>
              <p class="muted">Click an object or light to edit it.</p>
            }
          </section>
        </aside>
      </div>
    </app-editor-frame>
  `,
})
export class ModelEditorComponent implements OnInit, AfterViewInit, OnDestroy {
  private api = inject(AssetService);
  private hostRef = viewChild.required<ElementRef<HTMLDivElement>>('host');

  /** Public so the template can call copy / paste / duplicate / delete directly. */
  readonly scene = new ModelScene(inject(NgZone));

  readonly exports = EXPORTS;
  readonly axes = [0, 1, 2] as const;
  readonly groups: { id: TransformGroup; label: string; step: number }[] = [
    { id: 'position', label: 'Position', step: 0.1 },
    { id: 'rotation', label: 'Rotation °', step: 5 },
    { id: 'scale', label: 'Scale', step: 0.1 },
  ];

  current = signal<Asset | null>(null);
  status = signal('');
  docName = signal('');

  mode = signal<Mode>('translate');
  color = signal('#3b6cf6');
  info = signal<SelectionInfo | null>(null);
  uniform = signal(true);

  ambient = signal(true);
  sun = signal(true);
  shadows = signal(false);

  serverFormats = signal<string[] | null>(null);

  ngOnInit() {
    this.api.modelConverter().subscribe({
      next: c => this.serverFormats.set(c.formats),
      error: () => this.serverFormats.set([]),
    });
  }

  ngAfterViewInit() {
    this.scene.onSelectionChange = info => {
      this.info.set(info);
      if (info?.color) this.color.set(info.color); // the colour box follows the selection
    };
    this.scene.init(this.hostRef().nativeElement);
  }

  ngOnDestroy() {
    this.scene.dispose();
  }

  // --- editing ---------------------------------------------------------------

  add(kind: Primitive) {
    this.scene.addPrimitive(kind, this.color());
  }

  addLight() {
    this.scene.addPointLight('#ffffff');
  }

  setMode(mode: Mode) {
    this.mode.set(mode);
    this.scene.setMode(mode);
  }

  setColor(hex: string) {
    this.color.set(hex);
    this.scene.setColor(hex); // applies to the selection, and is the colour for new objects
  }

  setTransform(group: TransformGroup, axis: 0 | 1 | 2, value: string) {
    this.scene.setTransform(group, axis, Number(value), group === 'scale' && this.uniform());
  }

  setAmbient(on: boolean) {
    this.ambient.set(on);
    this.scene.setAmbient(on);
  }

  setSun(on: boolean) {
    this.sun.set(on);
    this.scene.setSun(on);
  }

  setShadows(on: boolean) {
    this.shadows.set(on);
    this.scene.setShadows(on);
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (isTyping(e.target)) return;
    const k = e.key.toLowerCase();

    if (e.ctrlKey || e.metaKey) {
      if (k === 'c') this.scene.copy();
      else if (k === 'v') this.scene.paste();
      else if (k === 'd') { e.preventDefault(); this.scene.duplicate(); }
      return;
    }
    const modes: Record<string, Mode> = { w: 'translate', e: 'rotate', r: 'scale' };
    if (modes[k]) this.setMode(modes[k]);
    else if (k === 'delete' || k === 'backspace') this.scene.deleteSelected();
  }

  // --- export ----------------------------------------------------------------

  async exportAs(format: string) {
    if (this.scene.isEmpty) {
      this.status.set('Add something to the scene first.');
      return;
    }
    const base = safeFileName(this.docName() || this.current()?.name || 'model');

    try {
      if (format === 'glb') {
        downloadBlob(new Blob([await this.scene.exportGlb()], { type: 'model/gltf-binary' }), `${base}.glb`);
        this.status.set(`Exported ${base}.glb`);
      } else if (format === 'gltf') {
        downloadBlob(new Blob([await this.scene.exportGltf()], { type: 'model/gltf+json' }), `${base}.gltf`);
        this.status.set(`Exported ${base}.gltf`);
      } else {
        // Everything else is converted by the server from the same GLB.
        this.status.set(`Converting to ${format.toUpperCase()}…`);
        const glb = new Blob([await this.scene.exportGlb()], { type: 'model/gltf-binary' });
        this.api.convertModel(glb, format).subscribe({
          next: blob => {
            downloadBlob(blob, `${base}.${format}`);
            this.status.set(`Exported ${base}.${format}`);
          },
          error: async err => this.status.set(`Export failed: ${await describeError(err)}`),
        });
      }
    } catch (err) {
      this.status.set(`Export failed: ${(err as Error).message}`);
    }
  }

  // --- load / save -----------------------------------------------------------

  openAsset(asset: Asset) {
    this.api.download(asset).subscribe({
      next: async blob => {
        try {
          await this.scene.loadGlb(await blob.arrayBuffer());
          this.current.set(asset);
          this.status.set(`Opened “${asset.name}”`);
        } catch {
          this.status.set('That file could not be read as a 3D model.');
        }
      },
      error: async err => this.status.set(`Open failed: ${await describeError(err)}`),
    });
  }

  async save(name: string) {
    try {
      const blob = new Blob([await this.scene.exportGlb()], { type: 'model/gltf-binary' });
      this.api.save({ id: this.current()?.id, kind: 'model', name, blob, filename: 'asset.glb' }).subscribe({
        next: asset => {
          this.current.set(asset);
          this.status.set(`Saved “${asset.name}”`);
        },
        error: async err => this.status.set(`Save failed: ${await describeError(err)}`),
      });
    } catch (err) {
      this.status.set(`Export failed: ${(err as Error).message}`);
    }
  }

  newDoc() {
    this.scene.clearContent();
    this.current.set(null);
    this.status.set('New scene');
  }

  onDeleted(id: string) {
    if (this.current()?.id === id) this.current.set(null);
    this.status.set('Deleted');
  }
}
