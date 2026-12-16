import { Component, effect, inject, input, output, signal } from '@angular/core';
import { Asset, AssetKind, AssetService } from '../core/asset.service';
import { askChoice } from '../core/dialog';

/** Lists saved assets of one kind. Reloads whenever `reloadToken` changes. */
@Component({
  selector: 'app-library',
  template: `
    <aside class="library" (mouseleave) = "closed.emit()">
      <div class="library-head">
        <h3>{{ kind() }} library</h3>
        <button class="icon" title="Close" aria-label="Close library" (click)="closed.emit()">✕</button>
      </div>
      @if (assets().length === 0) {
        <p class="muted">Nothing saved yet.</p>
      }
      <ul>        
        @for (a of assets(); track a.id) {
          <li [class.active]="a.id === selectedId()">
            <button class="link" [title]="a.name" (click)="open.emit(a)">{{ a.name }}</button>
            <button class="icon" title="Delete" (click)="remove(a)">✕</button>
            <small>{{ formatSize(a.size) }} · {{ a.extension }}</small>
          </li>
        }
      </ul>
    </aside>
  `,
})
export class LibraryComponent {
  private api = inject(AssetService);

  kind = input.required<AssetKind>();
  selectedId = input<string | null>(null);
  /** Pass any new value (e.g. the saved asset) to refresh the list. */
  reloadToken = input<unknown>(null);

  open = output<Asset>();
  closed = output<void>();
  deleted = output<string>();

  assets = signal<Asset[]>([]);

  constructor() {
    effect(() => {
      const kind = this.kind();
      this.reloadToken(); // tracked: re-run when it changes
      this.reload(kind);
    });
  }

  async remove(asset: Asset) {
    const choice = await askChoice(`Delete "${asset.name}"?`, 'This removes it from the library.', [
      { id: 'cancel', label: 'Cancel' },
      { id: 'delete', label: 'Delete', style: 'danger' },
    ]);
    if (choice !== 'delete') return;
    this.api.remove(asset.id).subscribe(() => {
      this.deleted.emit(asset.id);
      this.reload(this.kind());
    });
  }

  formatSize(bytes: number): string {
    return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  private reload(kind: AssetKind) {
    this.api.list(kind).subscribe(list => this.assets.set(list));
  }
}
