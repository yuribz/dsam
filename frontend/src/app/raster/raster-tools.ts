import { Shortcut, ToolButton } from '../core/keyboard';
import { BrushType, ShapeMode, ShapeType, Tool } from './raster-engine';

/** The toolbox, top to bottom. Each key is the shortcut that picks the tool. */
export const TOOLS: ToolButton<Tool>[] = [
  { id: 'brush', label: 'Brush', key: 'B' },
  { id: 'pencil', label: 'Pencil', key: 'P' },
  { id: 'eraser', label: 'Eraser', key: 'E' },
  { id: 'shape', label: 'Shapes', key: 'U' },
  { id: 'fill', label: 'Fill', key: 'G' },
  { id: 'eyedropper', label: 'Picker', key: 'I' },
  { id: 'select', label: 'Select', key: 'M' },
];

/** The brush types. Keys 1-4 pick one directly; B cycles through them. */
export const BRUSHES: ToolButton<BrushType>[] = [
  { id: 'round', label: 'Round', key: '1' },
  { id: 'soft', label: 'Soft', key: '2' },
  { id: 'spray', label: 'Spray', key: '3' },
  { id: 'marker', label: 'Marker', key: '4' },
];

export const SHAPES: { id: ShapeType; label: string }[] = [
  { id: 'line', label: 'Line' },
  { id: 'rect', label: 'Rectangle' },
  { id: 'ellipse', label: 'Ellipse' },
];

export const SHAPE_MODES: { id: ShapeMode; label: string }[] = [
  { id: 'outline', label: 'Outline' },
  { id: 'fill', label: 'Fill' },
  { id: 'both', label: 'Both' },
];

/** The keyboard cheat sheet, in the order it is shown. */
export const SHORTCUTS: Shortcut[] = [
  { keys: 'B', action: 'Brush (press again to cycle types, or 1–4)' },
  { keys: 'P', action: 'Pencil' },
  { keys: 'E', action: 'Eraser' },
  { keys: 'U', action: 'Shapes (press again to cycle)' },
  { keys: 'G', action: 'Fill bucket (left primary, right secondary; tolerance slider)' },
  { keys: 'I', action: 'Eyedropper (right-click or Shift+click for secondary)' },
  { keys: 'Alt+click', action: 'Eyedropper from any tool' },
  { keys: 'M', action: 'Select' },
  { keys: 'X', action: 'Swap colors' },
  { keys: 'D', action: 'Default colors' },
  { keys: '[  ]', action: 'Smaller / larger' }, // a non-breaking space keeps the two keys apart
  { keys: 'Shift', action: 'Constrain shapes' },
  { keys: 'Right-click', action: 'Draw with secondary color' },
  { keys: 'Ctrl+Z / Ctrl+Shift+Z', action: 'Undo / redo' },
  { keys: 'Ctrl+A', action: 'Select all' },
  { keys: 'Ctrl+C / X / V', action: 'Copy / cut / paste' },
  { keys: 'Wheel', action: 'Zoom at the cursor' },
  { keys: 'Middle / Space+drag', action: 'Pan' },
  { keys: 'Delete', action: 'Clear selection' },
  { keys: 'Enter / Esc', action: 'Drop / deselect' },
];
