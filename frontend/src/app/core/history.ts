import { computed, signal } from '@angular/core';

/**
 * Undo and redo for an editor whose whole state is one immutable value (a shape list, a track list).
 * The editor keeps the current value itself; this class keeps the values before and after it.
 *
 *   history.record(this.shapes());           // before changing
 *   const previous = history.undo(this.shapes());
 *   if (previous) this.shapes.set(previous);
 */
export class UndoHistory<T> {
  private readonly past = signal<T[]>([]);
  private readonly future = signal<T[]>([]);

  readonly canUndo = computed(() => this.past().length > 0);
  readonly canRedo = computed(() => this.future().length > 0);

  /** @param limit How many steps back can be undone. */
  constructor(private readonly limit = 50) {}

  /** Remembers the state as it was before a change. Any redo steps are forgotten. */
  record(before: T) {
    this.past.update(list => [...list, before].slice(-this.limit));
    this.future.set([]);
  }

  /** Returns the state to go back to, or null if there is none. */
  undo(current: T): T | null {
    const list = this.past();
    if (list.length === 0) return null;
    this.past.set(list.slice(0, -1));
    this.future.update(f => [...f, current]);
    return list[list.length - 1];
  }

  /** Returns the state to go forward to, or null if there is none. */
  redo(current: T): T | null {
    const list = this.future();
    if (list.length === 0) return null;
    this.future.set(list.slice(0, -1));
    this.past.update(p => [...p, current]);
    return list[list.length - 1];
  }

  /** Every state kept for undo or redo, for measuring how much memory they take. */
  entries(): T[] {
    return [...this.past(), ...this.future()];
  }

  clear() {
    this.past.set([]);
    this.future.set([]);
  }
}
