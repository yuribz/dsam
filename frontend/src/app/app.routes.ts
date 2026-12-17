import { Routes } from '@angular/router';
import { logoutGuard } from './core/auth.service';
import { warnUnsaved } from './core/unsaved';

// Each editor is lazy-loaded, so the first page load stays small.
export const routes: Routes = [
  { path: '', redirectTo: 'raster', pathMatch: 'full' },
  {
    path: 'raster',
    loadComponent: () => import('./raster/raster-editor.component').then(m => m.RasterEditorComponent),
    canDeactivate: [warnUnsaved],
  },
  {
    path: 'pixel',
    loadComponent: () => import('./pixel/pixel-editor.component').then(m => m.PixelEditorComponent),
    canDeactivate: [warnUnsaved],
  },
  {
    path: 'vector',
    loadComponent: () => import('./vector/vector-editor.component').then(m => m.VectorEditorComponent),
    canDeactivate: [warnUnsaved],
  },
  {
    path: 'audio',
    loadComponent: () => import('./audio/audio-editor.component').then(m => m.AudioEditorComponent),
    canDeactivate: [warnUnsaved],
  },
  {
    path: 'model',
    loadComponent: () => import('./model/model-editor.component').then(m => m.ModelEditorComponent),
    canDeactivate: [warnUnsaved],
  },
  { path: 'logout', canActivate: [logoutGuard], children: [] },
  { path: '**', redirectTo: 'raster' },
];
