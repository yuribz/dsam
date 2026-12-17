import { IconComponent } from '../shared/icon.component';
import {
  AfterViewInit, Component, ElementRef, HostListener, NgZone, OnDestroy, computed, inject, signal, viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AssetService } from '../core/asset.service';
import { EditorDocument } from '../core/editor-document';
import { hasCommandKey, isTyping, toolForKey } from '../core/keyboard';
import { MenuState } from '../core/menu-state';
import { UnsavedWork } from '../core/unsaved';
import { ColorBarComponent } from '../shared/color-bar.component';
import { EditorFrameComponent } from '../shared/editor-frame.component';
import { FileMenuComponent } from '../shared/file-menu.component';
import { MenuComponent } from '../shared/menu.component';
import { ShortcutHelpComponent } from '../shared/shortcut-help.component';
import { ToolboxComponent } from '../shared/toolbox.component';
import { Mode, ModelScene, Primitive, SelectionInfo, TransformGroup } from './model-scene';
import { EXPORTS, MODEL_SHORTCUTS, tools } from './model-tools';

@Component({
  selector: 'app-model-editor',
  imports: [
    EditorFrameComponent, FileMenuComponent, MenuComponent, ColorBarComponent, ToolboxComponent, ShortcutHelpComponent, IconComponent,
  ],
  templateUrl: './model-editor.component.html',
  styleUrl: './model-editor.component.css',
})
export class ModelEditorComponent implements AfterViewInit, OnDestroy, UnsavedWork {
  private api = inject(AssetService);
  private hostRef = viewChild.required<ElementRef<HTMLDivElement>>('host');

  // --- static tables -------------------------------------------------------

  readonly tools = tools;
  readonly shortcuts = MODEL_SHORTCUTS;
  readonly axes = [0, 1, 2] as const;
  readonly groups: { id: TransformGroup; label: string; step: number }[] = [
    { id: 'position', label: 'Position', step: 0.1 },
    { id: 'rotation', label: 'Rotation °', step: 5 },
    { id: 'scale', label: 'Scale', step: 0.1 },
  ];

  // --- state ---------------------------------------------------------------

  /** Public so the template can call copy / paste / duplicate / delete directly. */
  readonly scene = new ModelScene(inject(NgZone));
  readonly menus = new MenuState();

  mode = signal<Mode>('translate');
  readonly toolLabel = computed(() => this.tools.find(t => t.id === this.mode())?.label ?? '');
  color = signal('#3b6cf6');
  info = signal<SelectionInfo | null>(null);
  /** Objects in the scene, for the menu bar. A signal, so it refreshes even when a change happens outside Angular. */
  objectCount = signal(0);
  /** Scale keeps the object's proportions when on. Only shown while the Scale tool is active. */
  uniform = signal(true);
  showHelp = signal(false);

  /** Copy and Duplicate need a selected object; a light can't be copied. */
  readonly canCopy = computed(() => this.info()?.kind === 'object');
  readonly canDelete = computed(() => this.info() !== null);

  /** Preview lights live only in the view, so they are not saved with the model. */
  ambient = signal(true);
  sun = signal(true);
  shadows = signal(false);

  // --- lifecycle -----------------------------------------------------------

  ngAfterViewInit() {
    // The scene reports every add, delete, load and selection change here.
    this.scene.onSelectionChange = info => {
      this.info.set(info);
      this.objectCount.set(this.scene.objectCount);
      if (info?.color) this.color.set(info.color); // the colour box follows the selection
    };
    this.scene.init(this.hostRef().nativeElement);
    this.doc.markSaved();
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

  // --- view (preview lights) -------------------------------------------------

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

  // --- keyboard ------------------------------------------------------------

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (isTyping(e.target)) return;
    const key = e.key.toLowerCase();

    if (hasCommandKey(e)) {
      if (key === 'c') this.scene.copy();
      else if (key === 'v') this.scene.paste();
      else if (key === 'd') { e.preventDefault(); this.scene.duplicate(); }
      return;
    }

    const tool = toolForKey(this.tools, key);
    if (tool) this.setMode(tool.id);
    else if (key === 'delete' || key === 'backspace') this.scene.deleteSelected();
    else if (key === 'escape') this.menus.close();
    else if (key === '?') this.showHelp.set(!this.showHelp());
  }

  // --- file: open, save, export ----------------------------------------------

  /** The scene's file life cycle. Its snapshot is the scene as glTF text; preview lights are not part of it. */
  readonly doc = new EditorDocument<string>({
    kind: 'model',
    convertKind: 'model',
    exportFormats: EXPORTS,
    untitledName: 'model',
    newLabel: 'New scene',
    saveFileName: 'asset.glb',
    load: async blob => {
      try {
        await this.scene.loadGlb(await blob.arrayBuffer());
      } catch {
        throw new Error('That file could not be read as a 3D model.');
      }
    },
    encode: () => this.glbBlob(),
    exportFile: format => this.exportFile(format),
    clear: () => this.scene.clearContent(),
    snapshot: () => this.scene.exportGltf(),
    isUnchanged: (saved, now) => saved === now,
    isEmpty: () => this.scene.isEmpty,
    memoryUsage: () => ({ content: this.scene.memoryBytes, history: 0 }),
    whyNotExport: () => (this.scene.isEmpty ? 'Add something to the scene first.' : null),
  });

  hasUnsavedChanges() {
    return this.doc.hasUnsavedChanges();
  }

  save() {
    return this.doc.save();
  }

  private async glbBlob(): Promise<Blob> {
    return new Blob([await this.scene.exportGlb()], { type: 'model/gltf-binary' });
  }

  /** GLB and glTF are made in the browser; everything else is converted by the server from the GLB. */
  private async exportFile(format: string): Promise<Blob> {
    if (format === 'glb') return this.glbBlob();
    if (format === 'gltf') return new Blob([await this.scene.exportGltf()], { type: 'model/gltf+json' });
    return firstValueFrom(this.api.convert('model', await this.glbBlob(), 'model.glb', format));
  }
}
