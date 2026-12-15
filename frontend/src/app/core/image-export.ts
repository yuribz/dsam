import { firstValueFrom } from 'rxjs';
import { AssetService } from './asset.service';

/** Browser-side image encoding, so PNG/JPEG/WebP never need the server. */

export type BrowserImageType = 'image/png' | 'image/jpeg' | 'image/webp';

/** Largest side we will rasterise, to avoid blowing up memory on a huge scale factor. */
const MAX_SIDE = 8192;

/**
 * Encodes a canvas. JPEG has no transparency, and a transparent canvas would come out black,
 * so JPEG is drawn onto white first.
 */
export function canvasToBlob(src: HTMLCanvasElement, type: BrowserImageType, quality = 0.92): Promise<Blob> {
  let canvas = src;
  if (type === 'image/jpeg') {
    canvas = document.createElement('canvas');
    canvas.width = src.width;
    canvas.height = src.height;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(src, 0, 0);
  }
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      // Browsers that cannot encode a type silently hand back PNG instead: treat that as a failure.
      b => (b && b.type === type ? resolve(b) : reject(new Error(`This browser cannot encode ${type.split('/')[1].toUpperCase()}.`))),
      type,
      quality,
    ),
  );
}

const BROWSER_TYPES: Record<string, BrowserImageType> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

/**
 * Turns a canvas into a file of the chosen format: PNG/JPEG/WebP right here in the browser,
 * anything else (BMP, GIF) by sending a PNG to the server's image converter.
 */
export async function exportImage(api: AssetService, canvas: HTMLCanvasElement, format: string): Promise<Blob> {
  const type = BROWSER_TYPES[format];
  if (type) return canvasToBlob(canvas, type);
  const png = await canvasToBlob(canvas, 'image/png');
  return firstValueFrom(api.convert('image', png, 'image.png', format));
}

/**
 * Draws SVG text onto a canvas at the given pixel scale. The browser does the SVG parsing, which is
 * also why the server never receives SVG: it only ever sees already-rasterised pixels.
 */
export async function rasterizeSvg(svg: string, width: number, height: number, scale: number): Promise<HTMLCanvasElement> {
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  if (w < 1 || h < 1 || w > MAX_SIDE || h > MAX_SIDE) {
    throw new Error(`Image would be ${w}×${h}px. The limit is ${MAX_SIDE}px per side: use a smaller scale.`);
  }
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}
