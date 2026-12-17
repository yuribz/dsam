import { ExportFormat, IMAGE_EXPORTS } from '../core/export-formats';
import { Shortcut, ToolButton } from '../core/keyboard';

export type PixelTool = 'pencil' | 'eraser' | 'line' | 'rect' | 'ellipse' | 'fill' | 'eyedropper';

/** The toolbox, top to bottom. Each key is the shortcut that picks the tool. */
export const TOOLS: ToolButton<PixelTool>[] = [
  { id: 'pencil', label: 'Pencil', key: 'P' },
  { id: 'eraser', label: 'Eraser', key: 'E' },
  { id: 'line', label: 'Line', key: 'L' },
  { id: 'rect', label: 'Rectangle', key: 'R' },
  { id: 'ellipse', label: 'Ellipse', key: 'O' },
  { id: 'fill', label: 'Fill', key: 'G' },
  { id: 'eyedropper', label: 'Picker', key: 'I' },
];

/** Square canvas sizes offered in the Image menu. */
export const SIZE_PRESETS = [16, 32, 64, 128];

/** How many times larger an export can be than the artwork. */
export const EXPORT_SCALES = [1, 4, 8, 16];

export const EXPORTS: ExportFormat[] = IMAGE_EXPORTS;

/** The keyboard cheat sheet, in the order it is shown. */
export const SHORTCUTS: Shortcut[] = [
  { keys: 'P', action: 'Pencil' },
  { keys: 'E', action: 'Eraser' },
  { keys: 'L', action: 'Line' },
  { keys: 'R', action: 'Rectangle' },
  { keys: 'O', action: 'Ellipse' },
  { keys: 'G', action: 'Fill bucket' },
  { keys: 'I', action: 'Eyedropper (right-click for secondary)' },
  { keys: 'Alt+click', action: 'Eyedropper from any tool' },
  { keys: 'H', action: 'Show / hide the grid' },
  { keys: 'X', action: 'Swap colors' },
  { keys: 'D', action: 'Default colors' },
  { keys: 'Right-click', action: 'Draw with secondary color' },
  { keys: 'Ctrl+Z / Ctrl+Shift+Z', action: 'Undo / redo' },
  { keys: 'Wheel', action: 'Zoom at the cursor' },
  { keys: 'Middle / Space+drag', action: 'Pan' },
  { keys: 'Esc', action: 'Close menus' },
];
