import { showMessage } from './dialog';

/**
 * Saves a Blob to the user's computer. Browsers use their download mechanism. The desktop app's webview drops
 * downloads, so there the local server writes the file (see Dsam.Desktop; it also sets the cookie we look for).
 */
export function downloadBlob(blob: Blob, filename: string) {
  if (document.cookie.includes('dsam-desktop=1')) {
    void saveThroughDesktop(blob, filename);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Success is announced by the desktop app itself; only failure needs handling here. */
async function saveThroughDesktop(blob: Blob, filename: string) {
  try {
    const url = `/api/desktop/download?name=${encodeURIComponent(filename)}`;
    const response = await fetch(url, { method: 'POST', body: blob });
    if (!response.ok) throw new Error(response.statusText);
  } catch {
    void showMessage('Export failed', `Could not save ${filename} to your Downloads folder.`);
  }
}

/** Removes characters that are not allowed in file names on common systems. */
export function safeFileName(name: string, fallback = 'untitled'): string {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, '_').trim();
  return cleaned || fallback;
}
