import { activeLayer, addLayer, moveLayer, removeLayer, sameLayers, singleLayer, toggleLayer, withContent } from './layers';

describe('layers', () => {
  const one = singleLayer('a');
  const two = addLayer(one, 'b');
  const three = addLayer(two, 'c');
  const contents = (stack: typeof one) => stack.layers.map(l => l.content);

  it('adds above the active layer and selects the new one', () => {
    expect(contents(two)).toEqual(['a', 'b']);
    expect(activeLayer(two).content).toBe('b');
    expect(contents(addLayer({ ...two, activeId: one.activeId }, 'x'))).toEqual(['a', 'x', 'b']);
  });

  it('stops at three layers', () => {
    expect(addLayer(three, 'd')).toBe(three);
  });

  it('never removes the last layer', () => {
    expect(removeLayer(one, one.activeId)).toBe(one);
  });

  it('selects the layer below when the active one is removed', () => {
    expect(activeLayer(removeLayer(three, three.activeId)).content).toBe('b');
  });

  it('keeps names unique after a removal', () => {
    const gap = removeLayer(three, two.activeId);
    expect(addLayer(gap, 'd').layers.map(l => l.name).sort()).toEqual(['Layer 1', 'Layer 2', 'Layer 3']);
  });

  it('moves a layer, but not past either end', () => {
    expect(contents(moveLayer(three, three.activeId, -1))).toEqual(['a', 'c', 'b']);
    expect(moveLayer(three, three.activeId, 1)).toBe(three);
  });

  it('edits only the active layer', () => {
    expect(contents(withContent(two, 'z'))).toEqual(['a', 'z']);
  });

  it('counts visibility as a difference, but not which layer is active', () => {
    const same = (x: string, y: string) => x === y;
    expect(sameLayers(two, { ...two, activeId: one.activeId }, same)).toBeTrue();
    expect(sameLayers(two, toggleLayer(two, two.activeId), same)).toBeFalse();
  });
});
