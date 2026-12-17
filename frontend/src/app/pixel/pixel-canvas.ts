/** Moves pixel art in and out of the browser's canvas and image decoder. */
import { MAX_SIDE, PixelImage } from './pixel-image';

/** Draws the image at its real size onto the given canvas, or onto a new one. */
export function toCanvas(image: PixelImage, canvas = document.createElement('canvas')): HTMLCanvasElement {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  return canvas;
}

/** Reads an image file as pixel art. Throws an Error with a readable message if it can't be one. */
export async function decodeImage(blob: Blob): Promise<PixelImage> {
  let bitmap: ImageBitmap;
  try {
    // Without these options the browser may shift colours slightly while decoding.
    bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    throw new Error('That file could not be read as an image.');
  }
  try {
    const { width, height } = bitmap;
    if (width > MAX_SIDE || height > MAX_SIDE)
      throw new Error(`That image is ${width}×${height}. Pixel art can be up to ${MAX_SIDE}×${MAX_SIDE}; open it in Raster instead.`);

    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0);
    return { width, height, data: context.getImageData(0, 0, width, height).data };
  } finally {
    bitmap.close();
  }
}
