/** How much memory an editor's open work takes, in bytes. */
export interface MemoryUsage {
  /** The work as it is now. */
  content: number;
  /** What is kept only so that undo and redo work. */
  history: number;
}

/** A byte count for people: "812 B", "34 KB", "5.2 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Splits the bytes of some objects into content and history. Objects shared between the two
 * (undo steps reuse what did not change) are counted once, as content.
 */
export function measure<T>(current: Iterable<T>, past: Iterable<T>, sizeOf: (item: T) => number): MemoryUsage {
  const seen = new Set<T>();
  const sum = (items: Iterable<T>) => {
    let bytes = 0;
    for (const item of items) {
      if (seen.has(item)) continue;
      seen.add(item);
      bytes += sizeOf(item);
    }
    return bytes;
  };
  const content = sum(current);
  return { content, history: sum(past) };
}
