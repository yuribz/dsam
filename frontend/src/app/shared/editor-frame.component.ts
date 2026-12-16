import { Component, input, output, signal } from '@angular/core';
import { Asset, AssetKind } from '../core/asset.service';
import { LibraryComponent } from './library.component';

/**
 * Shared chrome for every editor: a slide-out library, the editor's own menus, tools and canvas
 * projected in, and a status line underneath.
 *
 *   <app-editor-frame ...>
 *     <div tools> ...menus and buttons... </div>
 *     ...canvas...
 *   </app-editor-frame>
 */
@Component({
  selector: 'app-editor-frame',
  imports: [LibraryComponent],
  template: `
    <div class="frame">
      <!-- The library is a slide-out drawer, so it doesn't take up space beside the editor. -->
      <div class="drawer" [class.open]="libraryOpen()" [attr.aria-hidden]="!libraryOpen()" [attr.inert]="libraryOpen() ? null : ''">
        <app-library
          [kind]="kind()"
          [selectedId]="current()?.id ?? null"
          [reloadToken]="current()"
          (open)="openFromLibrary($event)"
          (deleted)="deleted.emit($event)" 
          (closed)="libraryOpen.set(false)"
          />
      </div>

      <section class="main">
        <div class="tools">
          <ng-content select="[tools]" />
        </div>

        <div class="stage">
          <ng-content />
        </div>

        <footer class="statusbar" role="status">{{ status() }}</footer>
      </section>
    </div>
  `,
})
export class EditorFrameComponent {
  kind = input.required<AssetKind>();
  current = input<Asset | null>(null);
  status = input('');

  open = output<Asset>();
  deleted = output<string>();
  libraryOpen = signal(false);

  /** Opening an asset from the library closes the drawer so the editor is clear again. */
  openFromLibrary(asset: Asset) {
    this.libraryOpen.set(false);
    this.open.emit(asset);
  }
}
