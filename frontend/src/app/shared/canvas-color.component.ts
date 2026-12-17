import { Component, input } from '@angular/core';
import { CanvasColor } from '../core/canvas-color';

/** The "Canvas color" block of an editor's View menu. */
@Component({
  selector: 'app-canvas-color',
  templateUrl: './canvas-color.component.html',
  styleUrl: './canvas-color.component.css',
})
export class CanvasColorComponent {
  setting = input.required<CanvasColor>();

  readonly presets = [
    { label: 'White', color: '#ffffff' },
    { label: 'Light gray', color: '#c8ccd4' },
    { label: 'Gray', color: '#5e5e6e' },
    { label: 'Black', color: '#000000' },
    { label: 'Green', color: '#00b140' },
    { label: 'Magenta', color: '#ff00ff' },
  ];
}
