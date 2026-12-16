import { Component, input } from '@angular/core';

/**
 * Small line icons on a 24×24 grid, coloured with currentColor so they follow
 * the button's text colour (including the active/on state).
 *
 *   <app-icon name="brush" />
 */
@Component({
  selector: 'app-icon',
  templateUrl: './icon.component.html',
  styleUrl: './icon.component.css',
})
export class IconComponent {
  name = input.required<string>();
}
