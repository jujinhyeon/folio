import { StateEffect, StateField } from '@codemirror/state';
import { ySyncAnnotation } from 'y-codemirror.next';

export const pickBlocks = StateEffect.define<number>();

export const blockAnchor = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(pickBlocks)) return effect.value;
    if (value === null || tr.selection || tr.state.readOnly) return null;
    if (!tr.docChanged) return value;
    // Another person's edit leaves the blocks selected, unless it removed them.
    return tr.annotation(ySyncAnnotation) && !tr.newSelection.main.empty ? tr.changes.mapPos(value, 1) : null;
  },
});
