/** A format offered in an editor's File → Export menu. */
export interface ExportFormat {
  /** File extension, also the `to=` value sent to the server's converter. */
  id: string;
  label: string;
  /** True when the server makes this format. It is greyed out if the server can't. */
  server?: boolean;
}

/** Image formats for raster and vector export. PNG/JPEG/WebP are made in the browser, BMP/GIF by the server. */
export const IMAGE_EXPORTS: ExportFormat[] = [
  { id: 'png', label: 'PNG' },
  { id: 'jpg', label: 'JPEG' },
  { id: 'webp', label: 'WebP' },
  { id: 'bmp', label: 'BMP', server: true },
  { id: 'gif', label: 'GIF', server: true },
];
