/**
 * Layers inside a PNG. The picture itself is the flattened drawing, so any program can show it;
 * the separate layers ride along in a private chunk that other programs skip. No DOM and no Angular.
 */
import { MAX_LAYERS } from './layers';

/** One layer as stored in the file: its own PNG plus what the layers panel shows about it. */
export interface StoredLayer {
  name: string;
  visible: boolean;
  png: Uint8Array;
}

/** Lower-case first and second letter: ancillary and private. Lower-case last: safe to copy. */
const CHUNK_TYPE = 'dsLy';
const SIGNATURE_LENGTH = 8;

/** The PNG with the layers added as a chunk just before its end marker. */
export function embedLayers(png: Uint8Array, layers: StoredLayer[]): Uint8Array<ArrayBuffer> {
  const end = findChunk(png, 'IEND');
  if (!end) throw new Error('Not a PNG file.');

  // Chunk data: a 4-byte header length, a JSON header, then the layers' PNG files back to back.
  const header = new TextEncoder().encode(
    JSON.stringify(layers.map(({ name, visible, png }) => ({ name, visible, size: png.length }))),
  );
  const dataLength = 4 + header.length + layers.reduce((sum, l) => sum + l.png.length, 0);
  const chunk = new Uint8Array(12 + dataLength);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, dataLength);
  chunk.set(ascii(CHUNK_TYPE), 4);
  view.setUint32(8, header.length);
  chunk.set(header, 12);
  let at = 12 + header.length;
  for (const layer of layers) {
    chunk.set(layer.png, at);
    at += layer.png.length;
  }
  view.setUint32(at, crc32(chunk.subarray(4, at)));

  const result = new Uint8Array(png.length + chunk.length);
  result.set(png.subarray(0, end.start));
  result.set(chunk, end.start);
  result.set(png.subarray(end.start), end.start + chunk.length);
  return result;
}

/** The layers stored in a PNG, or null if it has none (or they can't be read: the flat picture still can). */
export function extractLayers(file: Uint8Array): StoredLayer[] | null {
  const chunk = findChunk(file, CHUNK_TYPE);
  if (!chunk) return null;
  try {
    const data = file.subarray(chunk.start + 8, chunk.start + 8 + chunk.length);
    const headerLength = new DataView(data.buffer, data.byteOffset).getUint32(0);
    const header: unknown = JSON.parse(new TextDecoder().decode(data.subarray(4, 4 + headerLength)));
    if (!Array.isArray(header) || header.length < 1 || header.length > MAX_LAYERS) return null;

    let at = 4 + headerLength;
    const layers = header.map(({ name, visible, size }) => {
      if (!Number.isSafeInteger(size) || size < 0 || at + size > data.length) throw new Error('bad size');
      const png = data.slice(at, at + size);
      at += size;
      return { name: String(name), visible: visible !== false, png };
    });
    return at === data.length ? layers : null;
  } catch {
    return null;
  }
}

function findChunk(png: Uint8Array, type: string): { start: number; length: number } | null {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const wanted = ascii(type);
  let at = SIGNATURE_LENGTH;
  if (png.length < at || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) return null;
  while (at + 12 <= png.length) {
    const length = view.getUint32(at);
    if (at + 12 + length > png.length) return null;
    if (wanted.every((byte, i) => png[at + 4 + i] === byte)) return { start: at, length };
    at += 12 + length;
  }
  return null;
}

function ascii(text: string): number[] {
  return [...text].map(c => c.charCodeAt(0));
}

let crcTable: Uint32Array | undefined;

function crc32(bytes: Uint8Array): number {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
