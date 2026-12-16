/** Keyboard helpers shared by every editor's shortcut handler. */

/** True while the user is typing in a form field, so single-letter shortcuts must not fire. */
export function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement;
}

/** Ctrl on Linux and Windows, Cmd on macOS. */
export function hasCommandKey(e: KeyboardEvent): boolean {
  return e.ctrlKey || e.metaKey;
}

/** A tool, as listed in an editor's toolbox. Pressing `key` switches to it. */
export interface ToolButton<Id extends string = string> {
  id: Id;
  label: string;
  /** One key, shown upper-case, e.g. "B". */
  key: string;
  /** Icon name for <app-icon>; defaults to the tool's id. */
  icon?: string;
}

/** The tool whose shortcut is `key` (any case), if there is one. */
export function toolForKey<T extends ToolButton>(tools: readonly T[], key: string): T | undefined {
  const wanted = key.toLowerCase();
  return tools.find(t => t.key.toLowerCase() === wanted);
}

/** One line of an editor's keyboard cheat sheet. */
export interface Shortcut {
  keys: string;
  action: string;
}
