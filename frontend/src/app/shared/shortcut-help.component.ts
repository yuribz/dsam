import { Component, input } from '@angular/core';
import { Shortcut } from '../core/keyboard';

/**
 * The keyboard cheat sheet that `?` toggles in every editor, drawn from the editor's shortcut table.
 *
 *   @if (showHelp()) { <app-shortcut-help [shortcuts]="shortcuts" /> }
 */
@Component({
  selector: 'app-shortcut-help',
  templateUrl: './shortcut-help.component.html',
  styleUrl: './shortcut-help.component.css',
})
export class ShortcutHelpComponent {
  shortcuts = input.required<readonly Shortcut[]>();
}
