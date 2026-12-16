import { signal } from '@angular/core';

/** Which menu in an editor's menu bar is open. Only one can be open at a time. */
export class MenuState {
  readonly openMenu = signal<string | null>(null);

  isOpen(name: string): boolean {
    return this.openMenu() === name;
  }

  toggle(name: string) {
    this.openMenu.set(this.isOpen(name) ? null : name);
  }

  close() {
    this.openMenu.set(null);
  }
}
