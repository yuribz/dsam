import { Routes } from '@angular/router';

// Each editor is lazy-loaded, so the first page load stays small.
export const routes: Routes = [
  { path: '', redirectTo: 'raster', pathMatch: 'full' },
  {
    path: 'raster',
    loadComponent: () => import('./raster/raster-editor.component').then(m => m.RasterEditorComponent),
  },
  {
    path: 'vector',
    loadComponent: () => import('./vector/vector-editor.component').then(m => m.VectorEditorComponent),
  },
  {
    path: 'audio',
    loadComponent: () => import('./audio/audio-editor.component').then(m => m.AudioEditorComponent),
  },
  {
    path: 'model',
    loadComponent: () => import('./model/model-editor.component').then(m => m.ModelEditorComponent),
  },
  { path: '**', redirectTo: 'raster' },
];
