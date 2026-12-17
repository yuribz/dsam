import { embedLayers, extractLayers } from './png-layers';

describe('png-layers', () => {
  async function png(color: string): Promise<Uint8Array> {
    const canvas = new OffscreenCanvas(2, 2);
    const context = canvas.getContext('2d')!;
    context.fillStyle = color;
    context.fillRect(0, 0, 2, 2);
    return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  }

  it('reads back the layers it wrote, in order', async () => {
    const layers = [
      { name: 'Layer 1', visible: true, png: await png('red') },
      { name: 'Layer 2', visible: false, png: await png('blue') },
    ];
    expect(extractLayers(embedLayers(await png('red'), layers))).toEqual(layers);
  });

  it('leaves a file the browser can still decode', async () => {
    const file = embedLayers(await png('red'), [{ name: 'a', visible: true, png: await png('blue') }]);
    const bitmap = await createImageBitmap(new Blob([file], { type: 'image/png' }));
    expect([bitmap.width, bitmap.height]).toEqual([2, 2]);
  });

  it('finds nothing in an ordinary PNG or in a file that is not a PNG', async () => {
    expect(extractLayers(await png('red'))).toBeNull();
    expect(extractLayers(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('rejects more layers than the editors allow', async () => {
    const layer = { name: 'x', visible: true, png: await png('red') };
    expect(extractLayers(embedLayers(await png('red'), [layer, layer, layer, layer]))).toBeNull();
  });
});
