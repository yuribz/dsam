import { Component, input, output } from '@angular/core';
import { ToolButton } from '../core/keyboard';
import { IconComponent } from './icon.component';

/**
 * The column of tool buttons on the left of an editor's workspace. Each button's tooltip shows
 * its shortcut key, e.g. "Brush (B)".
 *
 *   <app-toolbox [tools]="tools" [active]="tool()" (pick)="setTool($event)" />
 */
@Component({
  selector: 'app-toolbox',
  imports: [IconComponent],
  templateUrl: './toolbox.component.html',
  styleUrl: './toolbox.component.css',
})
export class ToolboxComponent {
  tools = input.required<readonly ToolButton[]>();
  active = input.required<string>();
  pick = output<any>();
}
