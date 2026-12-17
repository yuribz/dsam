import { inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Asset, AssetKind, AssetService, ConvertKind } from './asset.service';
import { downloadBlob, safeFileName } from './download';
import { describeError } from './errors';
import { ExportFormat } from './export-formats';
import { MemoryUsage } from './memory';
import { UnsavedWork, saveTarget } from './unsaved';

/**
 * What an editor tells {@link EditorDocument} about its own work. Everything else about opening,
 * saving, exporting and tracking unsaved changes is the same in every editor and lives in EditorDocument.
 *
 * `Snapshot` is whatever the editor can cheaply compare to tell whether its work changed since it
 * was saved: an SVG string, a pixel buffer, an immutable track list.
 */
export interface DocumentAdapter<Snapshot> {
  kind: AssetKind;
  /** The server's converter family for this editor's exports. */
  convertKind: ConvertKind;
  /** The formats in File → Export, in menu order. */
  exportFormats: ExportFormat[];
  /** Base file name for work that was never saved, e.g. "drawing". */
  untitledName: string;
  /** Status line text after File → New, e.g. "New drawing". */
  newLabel: string;
  /** File name sent when saving. Only its extension matters to the server, e.g. "asset.png". */
  saveFileName: string;

  /** Replaces the work with an opened library file. Throws an Error with a readable message if it can't. */
  load(blob: Blob, asset: Asset): Promise<void>;
  /** The work as a file for the asset library. */
  encode(): Promise<Blob>;
  /** The work as a file in an export format (one of `exportFormats`). */
  exportFile(format: string): Promise<Blob>;
  /** Empties the editor for File → New. */
  clear(): void;
  snapshot(): Snapshot | Promise<Snapshot>;
  isUnchanged(saved: Snapshot, now: Snapshot): boolean;
  isEmpty(): boolean;
  /** How much memory the work and its undo history take, for the status bar. */
  memoryUsage?(): MemoryUsage;

  /** Finishes anything half-done (a curve being drawn, a recording) before saving or exporting. */
  finishPendingWork?(): void | Promise<void>;
  /** True while there is half-done work that would be lost. */
  hasPendingWork?(): boolean;
  /** A reason saving is pointless right now (shown in the status line), or null. */
  whyNotSave?(): string | null;
  /** A reason exporting is pointless right now (shown in the status line), or null. */
  whyNotExport?(): string | null;
  /** Called after a successful save, once the status line says so. */
  onSaved?(asset: Asset): void;
  /** Called after any asset was deleted from the library. */
  onDeleted?(id: string): void;
}

/**
 * One editor's open document: which asset it is, the status line, the File menu actions and
 * unsaved-change tracking. Create it in a field initializer, so it can inject the AssetService:
 *
 *   readonly doc = new EditorDocument<string>({ kind: 'vector', ... });
 *
 * and call `doc.markSaved()` once the editor has drawn its empty starting state.
 */
export class EditorDocument<Snapshot> implements UnsavedWork {
  private readonly api = inject(AssetService);

  /** The library asset being edited, or null for work that was never saved. */
  readonly current = signal<Asset | null>(null);
  /** The editor's status line. */
  readonly status = signal('');
  /** Formats the server can make right now; null while unknown. */
  readonly serverFormats = signal<string[] | null>(null);

  /** The work as last saved, opened or started. */
  private saved?: Promise<Snapshot>;
  /** True when the saved copy was deleted from the library, so nothing on disk matches the work. */
  private detached = false;

  constructor(private readonly adapter: DocumentAdapter<Snapshot>) {
    this.api.converters().subscribe({
      next: converters => this.serverFormats.set(converters[adapter.convertKind]?.formats ?? []),
      error: () => this.serverFormats.set([]),
    });
  }

  get kind(): AssetKind {
    return this.adapter.kind;
  }

  get exportFormats(): ExportFormat[] {
    return this.adapter.exportFormats;
  }

  get newLabel(): string {
    return this.adapter.newLabel;
  }

  /** How much memory the open work takes, or null if the editor does not say. */
  memoryUsage(): MemoryUsage | null {
    return this.adapter.memoryUsage?.() ?? null;
  }

  /** Records the work as it is now as the saved state. */
  markSaved() {
    this.saved = Promise.resolve(this.adapter.snapshot());
    this.detached = false;
  }

  async hasUnsavedChanges(): Promise<boolean> {
    if (this.adapter.hasPendingWork?.()) return true;
    if (this.detached || !this.saved) return !this.adapter.isEmpty();
    return !this.adapter.isUnchanged(await this.saved, await this.adapter.snapshot());
  }

  newDoc() {
    this.adapter.clear();
    this.current.set(null);
    this.markSaved();
    this.status.set(this.adapter.newLabel);
  }

  /** Treats what is on screen as new, never-saved work, e.g. after opening a file from the computer. */
  startAsNew() {
    this.current.set(null); // Save must not overwrite the asset that was open before
    this.markSaved();
  }

  async open(asset: Asset) {
    let blob: Blob;
    try {
      blob = await firstValueFrom(this.api.download(asset));
    } catch (err) {
      this.status.set(`Open failed: ${await describeError(err)}`);
      return;
    }
    try {
      await this.adapter.load(blob, asset);
    } catch (err) {
      this.status.set(await describeError(err));
      return;
    }
    this.current.set(asset);
    this.markSaved();
    this.status.set(`Opened “${asset.name}”`);
  }

  /** Resolves to false if nothing was saved (cancelled, nothing to save, or failed). */
  async save(saveAs = false): Promise<boolean> {
    await this.adapter.finishPendingWork?.();
    const problem = this.adapter.whyNotSave?.();
    if (problem) {
      this.status.set(problem);
      return false;
    }
    const target = await saveTarget(this.current(), saveAs);
    if (!target) return false;

    try {
      const snapshot = await this.adapter.snapshot();
      const blob = await this.adapter.encode();
      const asset = await firstValueFrom(
        this.api.save({ ...target, kind: this.adapter.kind, blob, filename: this.adapter.saveFileName }),
      );
      this.current.set(asset);
      this.saved = Promise.resolve(snapshot);
      this.detached = false;
      this.status.set(`Saved “${asset.name}”`);
      this.adapter.onSaved?.(asset);
      return true;
    } catch (err) {
      this.status.set(`Save failed: ${await describeError(err)}`);
      return false;
    }
  }

  /** Downloads the work in `format`. Nothing is saved to the library. */
  async exportAs(format: string) {
    await this.adapter.finishPendingWork?.();
    const problem = this.adapter.whyNotExport?.();
    if (problem) {
      this.status.set(problem);
      return;
    }
    const fileName = `${safeFileName(this.current()?.name || this.adapter.untitledName)}.${format}`;
    try {
      this.status.set(`Exporting ${format.toUpperCase()}…`);
      downloadBlob(await this.adapter.exportFile(format), fileName);
      this.status.set(`Exported ${fileName}`);
    } catch (err) {
      this.status.set(`Export failed: ${await describeError(err)}`);
    }
  }

  /** The library deleted an asset. If it was this one, the work on screen is now the only copy. */
  onDeleted(id: string) {
    if (this.current()?.id === id) {
      this.current.set(null);
      this.detached = true;
    }
    this.status.set('Deleted');
    this.adapter.onDeleted?.(id);
  }
}
