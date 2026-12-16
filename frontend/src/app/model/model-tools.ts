import { ExportFormat } from '../core/export-formats';
import { Shortcut, ToolButton } from '../core/keyboard';
import type { Mode } from './model-scene';

/** The transform tools in the toolbox. Each id is the `Mode` the scene understands. */
export const tools: ToolButton<Mode>[] = [
  { id: 'translate', label: 'Move', key: 'W', icon: 'move' },
  { id: 'rotate', label: 'Rotate', key: 'E', icon: 'rotate' },
  { id: 'scale', label: 'Scale', key: 'R', icon: 'scale' },
];

/** The `?` cheat sheet for this editor. */
export const MODEL_SHORTCUTS: Shortcut[] = [
  { keys: 'W', action: 'Move' },
  { keys: 'E', action: 'Rotate' },
  { keys: 'R', action: 'Scale' },
  { keys: 'Ctrl+C', action: 'Copy' },
  { keys: 'Ctrl+V', action: 'Paste' },
  { keys: 'Ctrl+D', action: 'Duplicate' },
  { keys: 'Delete', action: 'Delete selection' },
  { keys: 'Esc', action: 'Close menus' },
  { keys: '?', action: 'This help' },
];

/** Formats the editor can write. glb/gltf are made in the browser; the rest by the server. */
export const EXPORTS: ExportFormat[] = [
  { id: 'glb', label: 'GLB', server: false },
  { id: 'gltf', label: 'glTF', server: false },
  { id: 'fbx', label: 'FBX', server: true },
  { id: 'obj', label: 'OBJ', server: true },
  { id: 'stl', label: 'STL', server: true },
  { id: 'ply', label: 'PLY', server: true },
  { id: 'dae', label: 'Collada', server: true },
];
