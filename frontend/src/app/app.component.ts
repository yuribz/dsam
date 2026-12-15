import { Component, effect, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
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
    { path: 'raster', label: 'Raster' },
    { path: 'vector', label: 'Vector' },
    { path: 'audio', label: 'Audio' },
    { path: 'model', label: '3D' },
  ];
}
