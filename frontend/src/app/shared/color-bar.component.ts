import { Component, ElementRef, computed, input, model, signal, viewChild } from '@angular/core';
import { IconComponent } from './icon.component';
import { hexToHsv, hsvToHex, normalizeHex } from './color';

type Slot = 'primary' | 'secondary';

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
/** Palette columns, and so the number of custom colour slots. */
const COLUMNS = 10;

/**
 * The colour strip in the toolbar, laid out like MS Paint's: the two colours, a palette with a row
 * for custom colours, and "Edit colors" for any other colour.
 * Click a palette colour to put it in the selected slot; right-click puts it in the second one.
 *
 *   <app-color-bar [(primary)]="primary" [(secondary)]="secondary" />
 *   <app-color-bar [single]="true" [(primary)]="color" />
 */
@Component({
  selector: 'app-color-bar',
  imports: [IconComponent],
  templateUrl: './color-bar.component.html',
  styleUrl: './color-bar.component.css',
})
export class ColorBarComponent {
  primary = model('#1d2330');
  secondary = model('#ffffff');
  /** Which of the two colours a palette click changes. */
  active = model<Slot>('primary');
  primaryLabel = input('Color 1');
  secondaryLabel = input('Color 2');
  /** Draws the first swatch as a ring, for a stroke colour. */
  primaryRing = input(false);
  /** Only one colour (the 3D editor): hides the second slot and the swap button. */
  single = input(false);

  protected readonly palette = [
    '#000000', '#7f7f7f', '#880015', '#ed1c24', '#ff7f27', '#fff200', '#22b14c', '#00a2e8', '#3f48cc', '#a349a4',
    '#ffffff', '#c3c3c3', '#b97a57', '#ffaec9', '#ffc90e', '#efe4b0', '#b5e61d', '#99d9ea', '#7092be', '#c8bfe7',
  ];

  /** Colours made with "Edit colors", newest first. */
  private readonly custom = signal<string[]>([]);
  protected readonly customSlots = computed(() => Array.from({ length: COLUMNS }, (_, i) => this.custom()[i] ?? null));

  private editor = viewChild.required<ElementRef<HTMLDialogElement>>('editor');

  // The picker's own state. Hue is kept separately so greys don't lose it.
  protected readonly draft = signal('#000000');
  protected readonly h = signal(0);
  protected readonly s = signal(0);
  protected readonly v = signal(0);
  protected readonly svBackground = computed(
    () => `linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, hsl(${this.h()}, 100%, 50%))`,
  );
  private drag: 'sv' | 'hue' | null = null;

  /** The slot a palette click changes; always the first one in single-colour mode. */
  private activeSlot(): Slot {
    return this.single() ? 'primary' : this.active();
  }

  swap() {
    const p = this.primary();
    this.primary.set(this.secondary());
    this.secondary.set(p);
  }

  pick(hex: string) {
    (this.activeSlot() === 'primary' ? this.primary : this.secondary).set(hex);
  }

  pickSecondary(e: Event, hex: string | null) {
    e.preventDefault();
    if (hex && !this.single()) this.secondary.set(hex);
  }

  openEditor() {
    this.show(this.activeSlot() === 'primary' ? this.primary() : this.secondary());
    this.editor().nativeElement.showModal();
  }

  accept() {
    const hex = this.draft();
    this.pick(hex);
    this.custom.update(list => [hex, ...list.filter(c => c !== hex)].slice(0, COLUMNS));
  }

  onHex(text: string) {
    const hex = normalizeHex(text);
    if (hex) this.show(hex);
  }

  /** Puts a colour in the picker and moves the knobs to match. */
  private show(hex: string) {
    const hsv = hexToHsv(hex, this.h());
    this.h.set(hsv.h);
    this.s.set(hsv.s);
    this.v.set(hsv.v);
    this.draft.set(hex);
  }

  // --- saturation / value square ---
  svDown(e: PointerEvent) {
    this.drag = 'sv';
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.svAt(e);
  }
  svMove(e: PointerEvent) {
    if (this.drag === 'sv') this.svAt(e);
  }
  private svAt(e: PointerEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const s = clamp01((e.clientX - r.left) / r.width);
    const v = 1 - clamp01((e.clientY - r.top) / r.height);
    this.s.set(s);
    this.v.set(v);
    this.draft.set(hsvToHex(this.h(), s, v));
  }

  // --- hue slider ---
  hueDown(e: PointerEvent) {
    this.drag = 'hue';
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.hueAt(e);
  }
  hueMove(e: PointerEvent) {
    if (this.drag === 'hue') this.hueAt(e);
  }
  private hueAt(e: PointerEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const h = clamp01((e.clientX - r.left) / r.width) * 359.999;
    this.h.set(h);
    this.draft.set(hsvToHex(h, this.s(), this.v()));
  }

  release() {
    this.drag = null;
  }
}
