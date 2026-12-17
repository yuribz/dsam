import { signal } from '@angular/core';

/**
 * The colour an editor shows behind transparent areas. A viewing preference, remembered in this
 * browser per editor; it is never saved into the drawing or its exports.
 */
export class CanvasColor {
  /** `#rrggbb`, or null for the editor's default background. */
  readonly value = signal<string | null>(null);
  private readonly key: string;

  constructor(editor: string) {
    this.key = `dsam.canvas-color.${editor}`;
    try {
      const stored = localStorage.getItem(this.key);
      if (stored && /^#[0-9a-f]{6}$/i.test(stored)) this.value.set(stored);
    } catch {
      /* storage is blocked: the choice lasts until the page closes */
    }
  }

  set(color: string | null) {
    this.value.set(color);
    try {
      if (color) localStorage.setItem(this.key, color);
      else localStorage.removeItem(this.key);
    } catch {
      /* see above */
    }
  }
}
