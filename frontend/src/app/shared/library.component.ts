import { IconComponent } from './icon.component';
import { Component, effect, inject, input, output, signal } from '@angular/core';
import { Asset, AssetKind, AssetService, StorageUsage } from '../core/asset.service';
import { AuthService } from '../core/auth.service';
import { askChoice } from '../core/dialog';

/** Lists saved assets of one kind. Reloads whenever `reloadToken` changes. */
@Component({
  selector: 'app-library',
  imports: [IconComponent],
  templateUrl: './library.component.html',
  styleUrl: './library.component.css',
})
export class LibraryComponent {
  private api = inject(AssetService);
  readonly auth = inject(AuthService);

  kind = input.required<AssetKind>();
  selectedId = input<string | null>(null);
  /** Pass any new value (e.g. the saved asset) to refresh the list. */
  reloadToken = input<unknown>(null);

  open = output<Asset>();
  closed = output<void>();
  deleted = output<string>();

  assets = signal<Asset[]>([]);
  usage = signal<StorageUsage | null>(null);

  constructor() {
    effect(() => {
      const kind = this.kind();
      this.reloadToken(); // tracked: re-run when it changes
      const state = this.auth.state(); // tracked: signing in can add assets to the list
      if (state === 'expired') {
        this.assets.set([]);
        this.usage.set(null);
      } else {
        this.reload(kind);
      }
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

  formatMegabytes(bytes: number): string {
    return (bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '');
  }

  private reload(kind: AssetKind) {
    this.api.usage().subscribe(usage => this.usage.set(usage));
    this.api.list(kind).subscribe(list => this.assets.set(list));
  }
}
