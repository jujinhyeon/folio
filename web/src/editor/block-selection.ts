import { StateEffect, StateField } from '@codemirror/state';

export const pickBlocks = StateEffect.define<number>();

export const blockAnchor = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(pickBlocks)) return effect.value;
    return tr.selection || tr.docChanged || tr.state.readOnly ? null : value;
  },
});
