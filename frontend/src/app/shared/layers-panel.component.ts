import { Component, computed, input, output } from '@angular/core';
import { Layer, LayerStack, MAX_LAYERS } from '../core/layers';

/**
 * The floating layers panel of the drawing editors. It only shows the stack and reports what was
 * clicked; the editor owns the layers and decides how each action is applied and undone.
 */
@Component({
  selector: 'app-layers-panel',
  templateUrl: './layers-panel.component.html',
  styleUrl: './layers-panel.component.css',
})
export class LayersPanelComponent {
  stack = input.required<LayerStack<unknown>>();

  pick = output<number>();
  add = output<void>();
  remove = output<number>();
  toggle = output<number>();
  move = output<{ id: number; by: 1 | -1 }>();

  readonly max = MAX_LAYERS;
  /** Top layer first, the way they lie on the canvas. */
  readonly rows = computed<Layer<unknown>[]>(() => [...this.stack().layers].reverse());
}
