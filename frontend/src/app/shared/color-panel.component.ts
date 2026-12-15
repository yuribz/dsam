import { Component, computed, effect, input, model, signal, untracked } from '@angular/core';
import { hexToHsv, hsvToHex, normalizeHex } from './color';

type Slot = 'primary' | 'secondary';

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/**
 * Floating colour panel: two colours (primary / secondary), swap them, pick with a
 * saturation-value square and a hue slider, type a hex code, or click a swatch.
 *
 * Use it with two-way bindings, e.g.
 *   <app-color-panel [(primary)]="primary" [(secondary)]="secondary" />
 * Place it inside a `position: relative` parent; it floats at the top right and can be dragged.
 * Pass `[bottom]="16"` to pin it to the bottom right instead (it then stays put, not draggable).
 */
@Component({
  selector: 'app-color-panel',
  template: `
    <div class="cp" [style.right.px]="right()" [style.top.px]="bottom() === null ? top() : null" [style.bottom.px]="bottom()">
      <div class="cp-head" (pointerdown)="dragStart($event)" (pointermove)="dragMove($event)" (pointerup)="dragEnd()">
        <span>Colors</span>
        <button class="icon" title="Collapse" (pointerdown)="$event.stopPropagation()" (click)="collapsed.set(!collapsed())">
          {{ collapsed() ? '▸' : '▾' }}
        </button>
      </div>

      @if (!collapsed()) {
        <div class="cp-body">
          <div class="cp-top">
            <div class="cp-swatches">
              <button class="sw secondary" [class.active]="active() === 'secondary'"
                      [style.background]="secondary()" title="Secondary color" (click)="active.set('secondary')"></button>
              <button class="sw primary" [class.active]="active() === 'primary'"
                      [style.background]="primary()" title="Primary color" (click)="active.set('primary')"></button>
            </div>
            <div class="cp-actions">
              <button title="Swap colors (X)" (click)="swap()">⇄</button>
              <button title="Default colors (D)" (click)="reset()">◩</button>
            </div>
          </div>

          <div class="cp-sv" [style.background]="svBackground()"
               (pointerdown)="svDown($event)" (pointermove)="svMove($event)" (pointerup)="release()">
            <div class="cp-knob" [style.left.%]="s() * 100" [style.top.%]="(1 - v()) * 100"></div>
          </div>

          <div class="cp-hue" (pointerdown)="hueDown($event)" (pointermove)="hueMove($event)" (pointerup)="release()">
            <div class="cp-hue-knob" [style.left.%]="(h() / 360) * 100"></div>
          </div>

          <input class="cp-hex" maxlength="7" spellcheck="false" [value]="activeColor()"
                 (change)="onHex($any($event.target).value)" (keydown)="$event.stopPropagation()" />

          <div class="cp-palette">
            @for (c of palette; track c) {
              <button class="chip" [style.background]="c" [title]="c" (click)="pick(c)"></button>
            }
          </div>

          @if (recent().length) {
            <div class="cp-palette">
              @for (c of recent(); track c) {
                <button class="chip" [style.background]="c" [title]="'Recent ' + c" (click)="pick(c)"></button>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class ColorPanelComponent {
  primary = model('#1d2330');
  secondary = model('#ffffff');
  /** Which of the two colours the picker is editing. */
  active = model<Slot>('primary');

  protected readonly palette = [
    '#000000', '#ffffff', '#7f7f7f', '#c3c3c3', '#880015', '#ed1c24', '#ff7f27', '#fff200',
    '#22b14c', '#00a2e8', '#3f48cc', '#a349a4', '#b97a57', '#ffaec9', '#ffc90e', '#b5e61d',
  ];

  protected readonly collapsed = signal(false);
  protected readonly recent = signal<string[]>([]);
  /** Distance from the bottom edge; when set, the panel is pinned there instead of using `top`. */
  bottom = input<number | null>(null);
  protected readonly right = signal(16);
  protected readonly top = signal(16);

  // The picker's own state. Kept separately so greys don't lose their hue.
  protected readonly h = signal(0);
  protected readonly s = signal(0);
  protected readonly v = signal(0);

  protected readonly activeColor = computed(() => (this.active() === 'primary' ? this.primary() : this.secondary()));
  protected readonly svBackground = computed(
    () => `linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, hsl(${this.h()}, 100%, 50%))`,
  );

  private drag: 'sv' | 'hue' | null = null;
  private panelDrag: { x: number; y: number; right: number; top: number } | null = null;

  constructor() {
    // If the colour changes from outside (swap, eyedropper, hex box), move the knobs to match.
    effect(() => {
      const hex = this.activeColor();
      untracked(() => {
        if (hsvToHex(this.h(), this.s(), this.v()) === hex) return;
        const hsv = hexToHsv(hex, this.h());
        this.h.set(hsv.h);
        this.s.set(hsv.s);
        this.v.set(hsv.v);
      });
    });
  }

  swap() {
    const p = this.primary();
    this.primary.set(this.secondary());
    this.secondary.set(p);
  }

  reset() {
    this.primary.set('#000000');
    this.secondary.set('#ffffff');
  }

  pick(hex: string) {
    this.setActive(hex);
    this.remember(hex);
  }

  onHex(text: string) {
    const hex = normalizeHex(text);
    if (hex) this.pick(hex);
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
    this.setActive(hsvToHex(this.h(), s, v));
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
    this.setActive(hsvToHex(h, this.s(), this.v()));
  }

  release() {
    if (this.drag) this.remember(this.activeColor());
    this.drag = null;
  }

  // --- moving the whole panel ---
  dragStart(e: PointerEvent) {
    if (this.bottom() !== null) return; // pinned panels stay where they are
    this.panelDrag = { x: e.clientX, y: e.clientY, right: this.right(), top: this.top() };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  dragMove(e: PointerEvent) {
    const d = this.panelDrag;
    if (!d) return;
    this.right.set(Math.max(0, d.right - (e.clientX - d.x)));
    this.top.set(Math.max(0, d.top + (e.clientY - d.y)));
  }
  dragEnd() {
    this.panelDrag = null;
  }

  private setActive(hex: string) {
    (this.active() === 'primary' ? this.primary : this.secondary).set(hex);
  }

  private remember(hex: string) {
    this.recent.update(list => [hex, ...list.filter(c => c !== hex)].slice(0, 10));
  }
}
