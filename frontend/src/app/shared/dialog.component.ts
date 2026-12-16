import { Component, ElementRef, computed, effect, viewChild } from '@angular/core';
import { DialogRequest, dialogRequest } from '../core/dialog';

/** Draws the current pop-up as a modal <dialog>: focus stays inside it and the page behind is inert. */
@Component({
  selector: 'app-dialog',
  template: `
    @for (d of requests(); track d.id) {
      <!-- Keys and pastes stop here, so editor shortcuts don't act on the page behind the pop-up. -->
      <dialog #box class="popup" [attr.aria-label]="d.title"
              (keydown)="$event.stopPropagation()" (paste)="$event.stopPropagation()"
              (cancel)="$event.preventDefault(); d.close(null)">
        <form (submit)="$event.preventDefault(); submit(d, field.value)">
          <h2>{{ d.title }}</h2>
          @if (d.message) {
            <p>{{ d.message }}</p>
          }
          <input #field class="name-input" [hidden]="d.input === undefined" [value]="d.input ?? ''"
                 [attr.autofocus]="d.input === undefined ? null : ''" placeholder="Untitled" aria-label="Name" />
          <div class="popup-buttons">
            @for (b of d.buttons; track b.id) {
              <button [type]="d.input !== undefined && b.id === 'ok' ? 'submit' : 'button'"
                      [class]="b.style ?? ''" [attr.autofocus]="d.input === undefined && b.style ? '' : null"
                      (click)="press(d, b.id)">{{ b.label }}</button>
            }
          </div>
        </form>
      </dialog>
    }
  `,
})
export class DialogComponent {
  private box = viewChild<ElementRef<HTMLDialogElement>>('box');

  requests = computed(() => {
    const d = dialogRequest();
    return d ? [d] : [];
  });

  constructor() {
    effect(() => {
      const el = this.box()?.nativeElement;
      if (el && !el.open) el.showModal();
    });
  }

  press(d: DialogRequest, button: string) {
    if (d.input === undefined) d.close(button);
    else if (button !== 'ok') d.close(null); // "ok" submits the form instead
  }

  submit(d: DialogRequest, value: string) {
    d.close(value.trim() || 'Untitled');
  }
}
