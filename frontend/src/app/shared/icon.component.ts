import { Component, input } from '@angular/core';

/**
 * Small line icons on a 24×24 grid, coloured with currentColor so they follow
 * the button's text colour (including the active/on state).
 *
 *   <app-icon name="brush" />
 */
@Component({
  selector: 'app-icon',
  template: `
    @switch (name()) {
      @case ('brush') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M18.5 3.5a2.1 2.1 0 0 1 3 3L11 15l-4 1 1-4z" />
          <path d="M6 19c1.2 0 2.4-.4 3.2-1.2L7 16c-.8.8-1.3 1.7-1 3z" />
        </svg>
      }
      @case ('pencil') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5z" />
          <path d="M14 7l3 3" />
        </svg>
      }
      @case ('eraser') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M3.5 14.5l8-8a2 2 0 0 1 2.8 0l4.2 4.2a2 2 0 0 1 0 2.8L12 20.5H8z" />
          <path d="M8.5 9.5l6 6" />
          <path d="M12 20.5h8.5" />
        </svg>
      }
      @case ('shape') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <rect x="3" y="3" width="10" height="10" rx="1.5" />
          <circle cx="16.5" cy="16.5" r="4.5" />
        </svg>
      }
      @case ('fill') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M4 11.5l7-7 7 7-7 7z" />
          <path d="M19.5 15.5c0 1.4-.9 2.5-2 2.5s-2-1.1-2-2.5c0-1 2-3.3 2-3.3s2 2.3 2 3.3z" />
        </svg>
      }
      @case ('eyedropper') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M4 20l.8-3.4 8.2-8.2 2.6 2.6-8.2 8.2z" />
          <path d="M11.5 9.9l2.6 2.6" />
          <path d="M14 7l3-3a2.1 2.1 0 0 1 3 3l-3 3" />
          <path d="M13 8l3 3" />
        </svg>
      }
      @case ('select') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="2.5 2.5" />
        </svg>
      }
      @case ('pointer') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M6 3l13 10h-6l-3.5 7z" />
        </svg>
      }
      @case ('node') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M6 16C6 9 10 6 16 6" />
          <rect x="3.5" y="16" width="5" height="5" />
          <rect x="16" y="3.5" width="5" height="5" />
        </svg>
      }
      @case ('curve') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M4 19C4 5 20 19 20 5" />
          <circle cx="4" cy="19" r="1.8" />
          <circle cx="20" cy="5" r="1.8" />
        </svg>
      }
      @case ('line') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M5 19L19 5" />
        </svg>
      }
      @case ('rect') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <rect x="4" y="6" width="16" height="12" rx="1" />
        </svg>
      }
      @case ('ellipse') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <ellipse cx="12" cy="12" rx="9" ry="7" />
        </svg>
      }
      @case ('builder') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <circle cx="9" cy="10" r="6" />
          <circle cx="15" cy="14" r="6" />
        </svg>
      }
      @case ('undo') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M9 14L4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
        </svg>
      }
      @case ('redo') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M15 14l5-5-5-5" />
          <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
        </svg>
      }
      @case ('clear') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M4 7h16" />
          <path d="M9 7V4.5h6V7" />
          <path d="M6.5 7l1 13h9l1-13" />
        </svg>
      }
      @case ('image') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="9" cy="10" r="1.8" />
          <path d="M21 17l-5.5-5.5L6 21" />
        </svg>
      }
      @case ('open') {
        <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
          <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h9A1.5 1.5 0 0 1 21 10v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />
        </svg>
      }
    }
  `,
  styles: `
    :host { display: inline-flex; }
    .ico { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  `,
})
export class IconComponent {
  name = input.required<string>();
}
