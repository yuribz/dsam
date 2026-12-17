import { Component, effect, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { IconComponent } from './shared/icon.component';
import { DialogComponent } from './shared/dialog.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, DialogComponent, IconComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  /** Dark unless the user has chosen light before. */
  readonly theme = signal<'dark' | 'light'>(localStorage.getItem('theme') === 'light' ? 'light' : 'dark');

  constructor() {
    effect(() => {
      document.documentElement.dataset['theme'] = this.theme();
      localStorage.setItem('theme', this.theme());
    });
  }

  toggleTheme() {
    this.theme.set(this.theme() === 'dark' ? 'light' : 'dark');
  }

  readonly modes = [
    { path: 'raster', label: 'Raster', icon: 'image' },
    { path: 'vector', label: 'Vector', icon: 'node' },
    { path: 'audio', label: 'Audio', icon: 'wave' },
    { path: 'model', label: '3D', icon: 'cube' },
  ];
}
