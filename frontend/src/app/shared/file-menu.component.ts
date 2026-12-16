import { Component, input, output } from '@angular/core';
import { EditorDocument } from '../core/editor-document';
import { ExportFormat } from '../core/export-formats';
import { MenuState } from '../core/menu-state';
import { MenuComponent } from './menu.component';

/**
 * The File menu of every editor: new, open, save and export, all acted on through the editor's
 * {@link EditorDocument}. Extra items can be projected in: [openItem] sits by "Open", [exportOption]
 * above the formats.
 *
 *   <app-file-menu [doc]="doc" [menus]="menus" (library)="frame.libraryOpen.set(true)" />
 */
@Component({
  selector: 'app-file-menu',
  imports: [MenuComponent],
  templateUrl: './file-menu.component.html',
  styleUrl: './file-menu.component.css',
})
export class FileMenuComponent {
  doc = input.required<EditorDocument<any>>();
  menus = input.required<MenuState>();
  /** "Open from library…" was picked; the editor frame owns the library drawer. */
  library = output<void>();

  /** Server formats stay disabled until the server has said it can write them. */
  isDisabled(format: ExportFormat): boolean {
    return !!format.server && !(this.doc().serverFormats() ?? []).includes(format.id);
  }

  /** The server answered, and it can't make this format. */
  isUnavailable(format: ExportFormat): boolean {
    return this.doc().serverFormats() !== null && this.isDisabled(format);
  }
}
