import { CanDeactivateFn } from '@angular/router';
import { Asset } from './asset.service';
import { askChoice, askName } from './dialog';

/** What every editor offers, so switching modes can't silently throw work away. */
export interface UnsavedWork {
  hasUnsavedChanges(): boolean | Promise<boolean>;
  /** Resolves to false if the work was not saved (cancelled or failed). */
  save(): Promise<boolean>;
}

/** Where a save should go. Asks for a name only for new work or "Save as"; null if the user cancels. */
export async function saveTarget(current: Asset | null, saveAs: boolean): Promise<{ id?: string; name: string } | null> {
  if (current && !saveAs) return { id: current.id, name: current.name };
  const name = await askName(saveAs ? 'Save as' : 'Save', current?.name);
  return name === null ? null : { name };
}

/** Route guard: leaving an editor with unsaved work offers to save it first. */
export const warnUnsaved: CanDeactivateFn<UnsavedWork> = async editor => {
  if (!(await editor.hasUnsavedChanges())) return true;
  const choice = await askChoice(
    'Save your work?',
    'You have unsaved changes. Leaving this editor will lose them unless you save.',
    [
      { id: 'cancel', label: 'Cancel' },
      { id: 'discard', label: 'Discard', style: 'danger' },
      { id: 'save', label: 'Save', style: 'primary' },
    ],
  );
  if (choice === 'save') return editor.save();
  return choice === 'discard';
};
