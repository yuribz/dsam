import { Component, computed, input, output, signal } from '@angular/core';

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
 * "Export [format ▾] [extras] [Export]" for every editor. It only picks a format and says so;
 * the editor decides how to produce the file. Extra controls (e.g. a scale box) can be projected in.
 */
@Component({
  selector: 'app-export-menu',
  template: `
    <label>Export
      <select [value]="format()" (change)="format.set($any($event.target).value)">
        @for (f of formats(); track f.id) {
          <option [value]="f.id" [disabled]="isDisabled(f)">
            {{ f.label }}{{ isUnavailable(f) ? ' (server unavailable)' : '' }}
          </option>
        }
      </select>
    </label>
    <ng-content />
    <button (click)="exportAs.emit(selected())" [disabled]="isDisabled(selectedFormat())">Export</button>
  `,
  styles: `:host { display: contents; }`,
})
export class ExportMenuComponent {
  formats = input.required<ExportFormat[]>();
  /** Formats the server can write (from /api/convert/capabilities); null while unknown or unreachable. */
  serverFormats = input<string[] | null>(null);

  exportAs = output<string>();

  format = signal('');
  selected = computed(() => this.format() || this.formats()[0]?.id || '');
  selectedFormat = computed(() => this.formats().find(f => f.id === this.selected()));

  /** Server formats stay disabled until the server has said it can write them. */
  isDisabled(f: ExportFormat | undefined) {
    return !!f?.server && !(this.serverFormats() ?? []).includes(f.id);
  }

  /**
   * The "(server unavailable)" note only appears once the server has answered. Showing it while the
   * answer is still loading would make the toolbar change width, and shift the canvas, a moment after load.
   */
  isUnavailable(f: ExportFormat | undefined) {
    return this.serverFormats() !== null && this.isDisabled(f);
  }
}
