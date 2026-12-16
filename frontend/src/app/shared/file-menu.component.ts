import { Component, input, model, output } from '@angular/core';

export interface ExportFormat {
  id: string;
  label: string;
  /** True when the server makes this format. It is greyed out if the server can't. */
  server?: boolean;
}

/** Image formats for raster and vector export. PNG/JPEG/WebP are made in the browser, BMP/GIF by the server. */
export const IMAGE_EXPORTS: ExportFormat[] = [
  { id: 'png', label: 'PNG' },
  { id: 'jpg', label: 'JPEG' },
  { id: 'webp', label: 'WebP' },
  { id: 'bmp', label: 'BMP', server: true },
  { id: 'gif', label: 'GIF', server: true },
];

/**
 * The File menu of every editor: new, open, save and export. It only says what was picked; the editor
 * does the work. Extra items can be projected in: [openItem] sits by "Open", [exportOption] above the formats.
 */
@Component({
  selector: 'app-file-menu',
  host: { class: 'menu-wrap' },
  template: `
    <button [class.on]="open()" [attr.aria-expanded]="open()" (click)="open.set(!open())">File</button>
    @if (open()) {
      <div class="menu-backdrop" (click)="open.set(false)"></div>
      <div class="menu-pop" role="menu">
        <button class="menu-item" (click)="pick(); newDoc.emit()">{{ newLabel() }}</button>
        <ng-content select="[openItem]" />
        <button class="menu-item" (click)="pick(); library.emit()">Open from library…</button>
        <div class="menu-sep"></div>
        <button class="menu-item" (click)="pick(); save.emit()">Save</button>
        <button class="menu-item" (click)="pick(); saveAs.emit()">Save as…</button>
        <div class="menu-sep"></div>
        <ng-content select="[exportOption]" />
        @for (f of formats(); track f.id) {
          <button class="menu-item" [disabled]="isDisabled(f)" (click)="pick(); exportAs.emit(f.id)">
            Export as {{ f.label }}{{ isUnavailable(f) ? ' (server unavailable)' : '' }}
          </button>
        }
      </div>
    }
  `,
})
export class FileMenuComponent {
  formats = input.required<ExportFormat[]>();
  /** Formats the server can write (from /api/convert/capabilities); null while unknown or unreachable. */
  serverFormats = input<string[] | null>(null);
  newLabel = input('New');
  open = model(false);

  newDoc = output<void>();
  library = output<void>();
  save = output<void>();
  saveAs = output<void>();
  exportAs = output<string>();

  pick() {
    this.open.set(false);
  }

  /** Server formats stay disabled until the server has said it can write them. */
  isDisabled(f: ExportFormat) {
    return !!f.server && !(this.serverFormats() ?? []).includes(f.id);
  }

  isUnavailable(f: ExportFormat) {
    return this.serverFormats() !== null && this.isDisabled(f);
  }
}
