import { signal } from '@angular/core';

/**
 * The app's own pop-ups, used instead of alert / confirm / prompt. Plain functions, so non-Angular code
 * can call them too; <app-dialog> (in the app root) draws whatever is in `dialogRequest`.
 */
export interface DialogButton {
  id: string;
  label: string;
  style?: 'primary' | 'danger';
}

export interface DialogRequest {
  id: number;
  title: string;
  message?: string;
  /** When set, the pop-up has a text box starting with this value, and submitting returns its text. */
  input?: string;
  buttons: DialogButton[];
  /** Called once with the button's id (or the typed text), or null if dismissed. */
  close: (result: string | null) => void;
}

export const dialogRequest = signal<DialogRequest | null>(null);
let nextId = 0;

function show(request: Omit<DialogRequest, 'id' | 'close'>): Promise<string | null> {
  dialogRequest()?.close(null); // only one pop-up at a time: the older one counts as cancelled
  return new Promise(resolve => {
    const id = ++nextId;
    dialogRequest.set({
      ...request,
      id,
      close: result => {
        if (dialogRequest()?.id === id) dialogRequest.set(null);
        resolve(result);
      },
    });
  });
}

/** Resolves to the chosen button's id, or null for Escape. */
export const askChoice = (title: string, message: string, buttons: DialogButton[]) =>
  show({ title, message, buttons });

/** Resolves to the trimmed name ("Untitled" if left empty), or null if cancelled. */
export const askName = (title: string, initial = '') =>
  show({ title, input: initial, buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Save', style: 'primary' }] });

export const showMessage = (title: string, message: string) =>
  show({ title, message, buttons: [{ id: 'ok', label: 'OK', style: 'primary' }] });
