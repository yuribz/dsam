import { Component, effect, input, output, signal, untracked } from '@angular/core';
import { Asset, AssetKind } from '../core/asset.service';
import { LibraryComponent } from './library.component';

/**
 * Shared chrome for every editor: library on the left, name + save bar on top,
 * and the editor's own tools and canvas projected in.
 *
 *   <app-editor-frame ...>
 *     <div tools> ...buttons... </div>
 *     <app-export-menu bar ... />   (optional: sits next to Save/New)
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
        <header class="bar">
          <button [class.on]="libraryOpen()" [attr.aria-expanded]="libraryOpen()" (click)="libraryOpen.set(!libraryOpen())"
                  title="Show or hide the library">Library</button>
          <input
            class="name"
            placeholder="Untitled"
            [value]="name()"
            (input)="setName($any($event.target).value)" />
          <button class="primary" (click)="save.emit(name().trim() || 'Untitled')">
            {{ current() ? 'Save' : 'Save as new' }}
          </button>
          <button (click)="newDoc.emit()">New</button>
          <ng-content select="[bar]" />
          <span class="status">{{ status() }}</span>
        </header>

        <div class="tools">
          <ng-content select="[tools]" />
        </div>

        <div class="stage">
          <ng-content />
        </div>
      </section>
    </div>
  `,
})
export class EditorFrameComponent {
  kind = input.required<AssetKind>();
  current = input<Asset | null>(null);
  status = input('');

  save = output<string>();
  newDoc = output<void>();
  open = output<Asset>();
  deleted = output<string>();
  /** Emits the text of the name box whenever it changes (typed or loaded). */
  nameChange = output<string>();

  name = signal('');
  libraryOpen = signal(false);

  /** Opening an asset from the library closes the drawer so the editor is clear again. */
  openFromLibrary(asset: Asset) {
    this.libraryOpen.set(false);
    this.open.emit(asset);
  }

  constructor() {
    // When a different asset becomes current, show its name in the box.
    effect(() => {
      const asset = this.current();
      untracked(() => this.setName(asset?.name ?? ''));
    });
  }

  setName(value: string) {
    this.name.set(value);
    this.nameChange.emit(value);
  }
}
