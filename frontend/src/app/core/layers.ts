/** A short stack of drawing layers, shared by the raster, pixel and vector editors. No DOM and no Angular. */

/** How many layers a drawing can have. */
export const MAX_LAYERS = 3;

/** One layer. `content` is whatever the editor draws with: a canvas, a pixel grid, a shape list. */
export interface Layer<T> {
  id: number;
  name: string;
  visible: boolean;
  content: T;
}

/** The layers of a drawing, bottom first, and which one is being edited. Never modified in place. */
export interface LayerStack<T> {
  layers: Layer<T>[];
  activeId: number;
}

let nextId = 0;

/** A new visible layer with an id no other layer has. */
export function makeLayer<T>(name: string, content: T, visible = true): Layer<T> {
  return { id: ++nextId, name, visible, content };
}

/** The stack of a fresh drawing: one layer. */
export function singleLayer<T>(content: T): LayerStack<T> {
  return stackOf([makeLayer('Layer 1', content)]);
}

/** A stack of the given layers (at least one), with the top one active. */
export function stackOf<T>(layers: Layer<T>[]): LayerStack<T> {
  return { layers, activeId: layers[layers.length - 1].id };
}

/** The layer being edited. */
export function activeLayer<T>(stack: LayerStack<T>): Layer<T> {
  return stack.layers.find(layer => layer.id === stack.activeId)!;
}

/** The stack with the active layer's content replaced. */
export function withContent<T>(stack: LayerStack<T>, content: T): LayerStack<T> {
  return { ...stack, layers: stack.layers.map(l => (l.id === stack.activeId ? { ...l, content } : l)) };
}

/** The stack with a new layer directly above the active one, selected. Unchanged if the stack is full. */
export function addLayer<T>(stack: LayerStack<T>, content: T): LayerStack<T> {
  if (stack.layers.length >= MAX_LAYERS) return stack;
  const names = new Set(stack.layers.map(l => l.name));
  let number = 1;
  while (names.has(`Layer ${number}`)) number++;
  const layer = makeLayer(`Layer ${number}`, content);
  const layers = [...stack.layers];
  layers.splice(layers.findIndex(l => l.id === stack.activeId) + 1, 0, layer);
  return { layers, activeId: layer.id };
}

/** The stack without a layer. Unchanged if it is the last one. */
export function removeLayer<T>(stack: LayerStack<T>, id: number): LayerStack<T> {
  const index = stack.layers.findIndex(l => l.id === id);
  if (index < 0 || stack.layers.length === 1) return stack;
  const layers = stack.layers.filter(l => l.id !== id);
  return { layers, activeId: stack.activeId === id ? layers[Math.max(0, index - 1)].id : stack.activeId };
}

/** The stack with a layer moved up (+1) or down (-1). Unchanged if it can't move that way. */
export function moveLayer<T>(stack: LayerStack<T>, id: number, by: 1 | -1): LayerStack<T> {
  const from = stack.layers.findIndex(l => l.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= stack.layers.length) return stack;
  const layers = [...stack.layers];
  [layers[from], layers[to]] = [layers[to], layers[from]];
  return { ...stack, layers };
}

/** The stack with a layer shown if it was hidden, or hidden if it was shown. */
export function toggleLayer<T>(stack: LayerStack<T>, id: number): LayerStack<T> {
  return { ...stack, layers: stack.layers.map(l => (l.id === id ? { ...l, visible: !l.visible } : l)) };
}

/** Same layers in the same order, with the same names, visibility and content. Ids and the active layer don't count. */
export function sameLayers<T>(a: LayerStack<T>, b: LayerStack<T>, sameContent: (x: T, y: T) => boolean): boolean {
  return a.layers.length === b.layers.length && a.layers.every((layer, i) => {
    const other = b.layers[i];
    return layer.name === other.name && layer.visible === other.visible && sameContent(layer.content, other.content);
  });
}

/** True if a flat file can't represent the stack, so the layers must be saved alongside the picture. */
export function needsLayerData<T>(stack: LayerStack<T>): boolean {
  return stack.layers.length > 1 || !stack.layers[0].visible;
}
