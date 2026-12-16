/** The vector editor's tools, the shape operations in its Object menu, and its cheat sheet. */
import { Shortcut, ToolButton } from '../core/keyboard';
import { BooleanOp } from './boolean';

export type Tool = 'select' | 'node' | 'builder' | 'curve' | 'pen' | 'line' | 'rect' | 'ellipse' | 'eraser';

/** Tools that keep the shape selection when you switch between them. */
export const SELECTING: Tool[] = ['select', 'node', 'builder'];

export const tools: ToolButton<Tool>[] = [
  { id: 'select', label: 'Select', key: 'V', icon: 'pointer' },
  { id: 'node', label: 'Edit nodes', key: 'A', icon: 'node' },
  { id: 'builder', label: 'Shape builder', key: 'B', icon: 'builder' },
  { id: 'curve', label: 'Bezier curve', key: 'C', icon: 'curve' },
  { id: 'pen', label: 'Pen', key: 'P', icon: 'pencil' },
  { id: 'line', label: 'Line', key: 'L', icon: 'line' },
  { id: 'rect', label: 'Rectangle', key: 'R', icon: 'rect' },
  { id: 'ellipse', label: 'Ellipse', key: 'O', icon: 'ellipse' },
  { id: 'eraser', label: 'Eraser', key: 'E', icon: 'eraser' },
];

/** The operations that combine selected shapes into one. */
export const booleanOps: { id: BooleanOp; label: string; hint: string }[] = [
  { id: 'union', label: 'Union', hint: 'Merge the selected shapes into one' },
  { id: 'subtract', label: 'Subtract', hint: 'Cut the other shapes out of the lowest one (orange outline)' },
  { id: 'intersect', label: 'Intersect', hint: 'Keep only where all selected shapes overlap' },
  { id: 'exclude', label: 'Exclude', hint: 'Keep everything except the overlaps' },
];

/** Which way each arrow key nudges the selection, in steps of (dx, dy). */
export const ARROW_DIRECTIONS: Record<string, [number, number]> = {
  arrowleft: [-1, 0],
  arrowright: [1, 0],
  arrowup: [0, -1],
  arrowdown: [0, 1],
};

/** The keyboard cheat sheet that `?` shows. */
export const VECTOR_SHORTCUTS: Shortcut[] = [
  { keys: 'V', action: 'Select and move shapes' },
  { keys: 'A', action: 'Edit nodes' },
  { keys: 'B', action: 'Shape builder' },
  { keys: 'C', action: 'Bezier curve (Enter finishes, Esc cancels)' },
  { keys: 'P', action: 'Pen' },
  { keys: 'L', action: 'Line' },
  { keys: 'R', action: 'Rectangle' },
  { keys: 'O', action: 'Ellipse' },
  { keys: 'E', action: 'Eraser' },
  { keys: 'X', action: 'Swap stroke and fill colors' },
  { keys: 'D', action: 'Default colors' },
  { keys: 'Ctrl+Z / Ctrl+Shift+Z', action: 'Undo / redo' },
  { keys: 'Ctrl+A', action: 'Select all shapes (or all nodes)' },
  { keys: 'Shift+click', action: 'Add to or remove from the selection' },
  { keys: 'Arrows', action: 'Nudge the selection (Shift: by 10)' },
  { keys: 'Click a path (A)', action: 'Add a node there' },
  { keys: 'Alt+drag handle', action: 'Move one curve handle on its own' },
  { keys: 'Wheel', action: 'Zoom at the cursor' },
  { keys: 'Middle / Space+drag', action: 'Pan' },
  { keys: 'Delete', action: 'Delete selection' },
  { keys: 'Esc', action: 'Deselect' },
];
