import { writeOfflineDraft, type SavedDocument } from '../app/offline/savedDocuments';
import { scheduleCopySync } from '../app/offline/readerSync';
import type { Labels } from './view';

function button(label: string, run: () => void) {
  const action = document.createElement('button');
  action.textContent = label;
  action.onclick = run;
  return action;
}

export function protectUnsavedText(input: HTMLTextAreaElement, labels: Labels) {
  const page = input.closest('.page');
  if (!page || input.readOnly) return;
  input.readOnly = true;
  input.setAttribute('aria-label', labels.conflict);
  input.onfocus = () => input.select();
  page.querySelector('.actions')?.replaceChildren();
  const status = page.querySelector('[role=status]');
  if (status) status.textContent = labels.conflict;
}

export function documentActions(page: HTMLElement, doc: SavedDocument, labels: Labels) {
  const actions = document.createElement('div');
  actions.className = 'actions';
  const message = document.createElement('p');
  message.role = 'status';
  const blocked = doc.conflict || (doc.draft !== undefined && (!doc.editable || !doc.revision));
  message.textContent = blocked ? labels.conflict : doc.draft !== undefined ? labels.pending : '';
  if (doc.editable && doc.revision && !doc.conflict) {
    const edit = button(labels.edit, () => {
      const input = document.createElement('textarea');
      input.dataset.editing = 'true';
      input.setAttribute('aria-label', labels.edit);
      input.value = doc.draft ?? doc.markdown;
      const cancel = button(labels.cancel, () => {
        input.remove();
        actions.replaceChildren(edit);
        page.querySelector('article')!.hidden = false;
        edit.focus();
      });
      const save = button(labels.save, async () => {
        save.disabled = cancel.disabled = input.disabled = true;
        try {
          if (!await writeOfflineDraft(doc, input.value)) throw new Error('Stale copy');
          void scheduleCopySync();
          input.remove();
          window.dispatchEvent(new Event('folio-draft-saved'));
        } catch {
          save.disabled = cancel.disabled = input.disabled = false;
          message.textContent = labels.failed;
        }
      });
      actions.replaceChildren(save, cancel);
      page.querySelector('article')!.hidden = true;
      message.after(input);
      input.focus();
    });
    actions.append(edit);
  }
  page.append(actions, message);
  if (blocked && doc.draft !== undefined) {
    const draft = document.createElement('textarea');
    draft.readOnly = true;
    draft.setAttribute('aria-label', labels.conflict);
    draft.value = doc.draft;
    draft.onfocus = () => draft.select();
    page.append(draft);
  }
}

export function attachments(page: HTMLElement, doc: SavedDocument, labels: Labels) {
  for (const file of doc.files ?? []) {
    const action = button(file.name, () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file.data);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    });
    action.className = 'attachment';
    page.append(action);
  }
  if (doc.incomplete) {
    const limit = document.createElement('p');
    limit.textContent = labels.incomplete;
    page.append(limit);
  }
}
