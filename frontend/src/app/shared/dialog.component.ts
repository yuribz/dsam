import { Component, ElementRef, computed, effect, viewChild } from '@angular/core';
import { DialogRequest, dialogRequest } from '../core/dialog';

/** Draws the current pop-up as a modal <dialog>: focus stays inside it and the page behind is inert. */
@Component({
  selector: 'app-dialog',
  templateUrl: './dialog.component.html',
  styleUrl: './dialog.component.css',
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
