import { Component, computed, input } from '@angular/core';
import { MenuState } from '../core/menu-state';

/**
 * One drop-down menu in an editor's menu bar. Its items are projected in; clicking a
 * `button.menu-item` closes the menu after the button's own click handler has run.
 *
 *   <app-menu label="Selection" [menus]="menus">
 *     <button class="menu-item" (click)="selectAll()">Select all <kbd>Ctrl+A</kbd></button>
 *   </app-menu>
 */
@Component({
  selector: 'app-menu',
  host: { class: 'menu-wrap' },
  templateUrl: './menu.component.html',
  styleUrl: './menu.component.css',
})
export class MenuComponent {
  label = input.required<string>();
  /** Shared by every menu in the bar, so opening one closes the others. */
  menus = input.required<MenuState>();

  readonly isOpen = computed(() => this.menus().isOpen(this.label()));

  closeAfterItemClick(event: MouseEvent) {
    if ((event.target as Element).closest('button.menu-item')) this.menus().close();
  }
}
