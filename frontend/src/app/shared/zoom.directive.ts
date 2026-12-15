import { AfterViewInit, Directive, ElementRef, HostListener, NgZone, OnDestroy, inject, signal } from '@angular/core';

const MIN = 0.1;
const MAX = 16;
/** How much of the document must stay on screen, so it can't be panned out of reach. */
const KEEP = 48;

/**
 * Krita-style canvas navigation. The host is a fixed window onto its first child, which is only
 * ever moved and scaled visually, so zooming never changes the page layout.
 *
 *   wheel                     zoom about the cursor
 *   Shift+wheel               pan sideways
 *   middle drag, Space+drag   pan
 *
 *   <div class="scroller" appZoom #zoom="appZoom"> <canvas ...> </div>
 */
@Directive({ selector: '[appZoom]', exportAs: 'appZoom' })
export class ZoomDirective implements AfterViewInit, OnDestroy {
  private host: HTMLElement = inject(ElementRef).nativeElement;
  private zone = inject(NgZone);
  readonly level = signal(1);

  /** Where the document's top-left corner sits inside the host, in screen pixels. */
  private x = 0;
  private y = 0;
  private view = { w: 0, h: 0 };
  private doc = { w: 0, h: 0 };
  private observer?: ResizeObserver;
  private drag: { id: number; x: number; y: number } | null = null;
  private hovering = false;
  private space = false;

  percent() {
    return Math.round(this.level() * 100);
  }

  /** Back to 100%, centred. */
  reset() {
    this.level.set(1);
    this.center();
  }

  ngAfterViewInit() {
    const target = this.target();
    if (!target) return;
    this.observer = new ResizeObserver(() => this.zone.run(() => this.measure()));
    this.observer.observe(this.host);
    this.observer.observe(target);
    // Capture phase: a pan must be claimed before the canvas starts drawing.
    this.host.addEventListener('pointerdown', this.startPan, true);
  }

  ngOnDestroy() {
    this.observer?.disconnect();
    this.host.removeEventListener('pointerdown', this.startPan, true);
  }

  @HostListener('wheel', ['$event'])
  onWheel(e: WheelEvent) {
    e.preventDefault();
    // Some browsers report mouse wheels in lines rather than pixels.
    const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1;
    if (e.shiftKey) {
      this.x -= (e.deltaX || e.deltaY) * unit;
      this.draw();
      return;
    }
    // One notch (100px) is a quarter of a doubling; touchpads send smaller, smoother steps.
    const step = Math.max(-100, Math.min(100, e.deltaY * unit));
    const next = Math.max(MIN, Math.min(MAX, this.level() * 2 ** (-step / 400)));
    const r = this.host.getBoundingClientRect();
    const cx = e.clientX - r.left;
    const cy = e.clientY - r.top;
    const ratio = next / this.level();
    this.x = cx - (cx - this.x) * ratio;
    this.y = cy - (cy - this.y) * ratio;
    this.level.set(next);
    this.draw();
  }

  private startPan = (e: PointerEvent) => {
    if (e.button !== 1 && !(e.button === 0 && this.space)) return;
    e.preventDefault();
    e.stopPropagation();
    this.host.setPointerCapture(e.pointerId);
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    this.host.classList.add('panning');
  };

  @HostListener('pointermove', ['$event'])
  onMove(e: PointerEvent) {
    if (this.drag?.id !== e.pointerId) return;
    this.x += e.clientX - this.drag.x;
    this.y += e.clientY - this.drag.y;
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    this.draw();
  }

  @HostListener('pointerup', ['$event'])
  @HostListener('pointercancel', ['$event'])
  endPan(e: PointerEvent) {
    if (this.drag?.id !== e.pointerId) return;
    this.drag = null;
    this.host.classList.remove('panning');
  }

  @HostListener('pointerenter')
  onEnter() { this.hovering = true; }

  @HostListener('pointerleave')
  onLeave() { this.hovering = false; }

  @HostListener('document:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent) {
    // Only take Space while the pointer is over the canvas, so buttons elsewhere still work.
    if (e.code !== 'Space' || !this.hovering || e.target instanceof HTMLInputElement) return;
    e.preventDefault();
    this.setSpace(true);
  }

  @HostListener('document:keyup', ['$event'])
  onKeyUp(e: KeyboardEvent) {
    if (e.code !== 'Space' || !this.space) return;
    e.preventDefault();
    this.setSpace(false);
  }

  @HostListener('window:blur')
  onBlur() { this.setSpace(false); }

  private setSpace(down: boolean) {
    this.space = down;
    this.host.classList.toggle('pan-ready', down);
  }

  private target(): HTMLElement | SVGElement | null {
    return this.host.firstElementChild as HTMLElement | SVGElement | null;
  }

  /** Reacts to the window or the document changing size. */
  private measure() {
    const target = this.target();
    if (!target) return;
    const box = target.getBoundingClientRect();
    const doc = { w: box.width / this.level(), h: box.height / this.level() };
    const view = { w: this.host.clientWidth, h: this.host.clientHeight };
    if (!view.w || !view.h) return;

    const newDocument = Math.abs(doc.w - this.doc.w) > 0.5 || Math.abs(doc.h - this.doc.h) > 0.5;
    const oldView = this.view;
    this.view = view;
    this.doc = doc;

    if (newDocument) {
      // First view, or a different canvas size: show all of it, at no more than 100%.
      const fit = Math.min(1, (view.w - 32) / doc.w, (view.h - 32) / doc.h);
      this.level.set(Math.max(MIN, fit));
      this.center();
    } else {
      // The window changed: keep the same spot in the middle.
      this.x += (view.w - oldView.w) / 2;
      this.y += (view.h - oldView.h) / 2;
      this.draw();
    }
  }

  private center() {
    this.x = (this.view.w - this.doc.w * this.level()) / 2;
    this.y = (this.view.h - this.doc.h * this.level()) / 2;
    this.draw();
  }

  private draw() {
    const target = this.target();
    if (!target) return;
    const z = this.level();
    this.x = Math.max(KEEP - this.doc.w * z, Math.min(this.view.w - KEEP, this.x));
    this.y = Math.max(KEEP - this.doc.h * z, Math.min(this.view.h - KEEP, this.y));
    target.style.transform = `translate(${Math.round(this.x)}px, ${Math.round(this.y)}px) scale(${z})`;
    this.host.classList.toggle('zoomed-in', z > 1);
  }
}
