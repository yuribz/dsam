import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { Asset } from '../core/asset.service';
import { EditorDocument } from '../core/editor-document';
import { MemoryUsage, formatBytes } from '../core/memory';
import { LibraryComponent } from './library.component';

/**
 * Shared chrome for every editor: a slide-out library, the editor's own menus, tools and canvas
 * projected in, and a status line underneath. Opening and deleting library assets go straight
 * to the editor's document.
 *
 *   <app-editor-frame #frame [doc]="doc">
 *     <div tools> ...menu bar and ribbon... </div>
 *     ...canvas...
 *   </app-editor-frame>
 */
@Component({
  selector: 'app-editor-frame',
  imports: [LibraryComponent],
  templateUrl: './editor-frame.component.html',
  styleUrl: './editor-frame.component.css',
})
export class EditorFrameComponent {
  doc = input.required<EditorDocument<any>>();
  libraryOpen = signal(false);
  readonly memory = signal<MemoryUsage | null>(null);
  readonly formatBytes = formatBytes;

  constructor() {
    // Sampled rather than computed: much of what is measured (canvases, the 3D scene) is not reactive.
    const sample = () => this.memory.set(this.doc().memoryUsage());
    const first = setTimeout(sample);
    const timer = setInterval(sample, 1000);
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(first);
      clearInterval(timer);
    });
  }

  /** Opening an asset from the library closes the drawer so the editor is clear again. */
  openFromLibrary(asset: Asset) {
    this.libraryOpen.set(false);
    void this.doc().open(asset);
  }
}
