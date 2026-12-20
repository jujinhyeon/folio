import { completionStatus } from '@codemirror/autocomplete';
import { Prec, type Extension } from '@codemirror/state';
import { Decoration, EditorView, keymap, ViewPlugin, type Command, type ViewUpdate } from '@codemirror/view';
import { copySyncedBlock, syncTarget } from './synced-paragraph';
import { literalBlockEnd } from './block-commands';
import { toggleField, toggleFoldAt } from './toggle-fold';
import { blockAnchor } from './block-selection';
import { isLive, pageContextFacet } from './live-preview';
import { t } from './i18n';
import { openMenu, type MenuEntry, type MenuHandle } from './popup-menu';
import {
  activeBlocks, blockAt, bounds, canConvert, columnDrop, levelDrop, conversions, convertBlocks, deleteBlocks, duplicateBlocks,
  moveBlocks, nestBlocks, pageBlocks, selectBlocks, type BlockRange,
} from './page-blocks';

function enabled(view: EditorView): boolean {
  return isLive(view.state) && !view.state.readOnly && view.state.facet(EditorView.editable) && !view.composing;
}

function startBlock(view: EditorView, from: number, to: number): boolean {
  const { state } = view;
  if (!enabled(view) || from !== to || state.selection.ranges.length !== 1 || !state.selection.main.empty) return false;
  const line = state.doc.lineAt(from);
  if (from !== line.to) return false;
  const insert = line.text === '[]' ? '- [ ] ' : line.text === '>' ? '> [!toggle]- ' : line.text === '"' ? '> ' : null;
  if (!insert || literalBlockEnd(state, from) !== null) return false;
  const previous = line.number > 1 ? state.doc.line(line.number - 1).text : '';
  const prefix = previous.startsWith('>') && insert.startsWith('>') ? '\n' : '';
  view.dispatch({
    changes: { from: line.from, to, insert: prefix + insert },
    selection: { anchor: line.from + prefix.length + insert.length }, userEvent: 'input.type',
  });
  return true;
}

function leaveEmptyTask(view: EditorView): boolean {
  const { state } = view;
  const { head, empty } = state.selection.main;
  if (!empty || !enabled(view) || state.selection.ranges.length !== 1 || completionStatus(state)) return false;
  const line = state.doc.lineAt(head);
  if (head !== line.to || !/^[-+*] +\[[ xX]\] *$/.test(line.text) || literalBlockEnd(state, head) !== null) return false;
  const insert = line.number > 1 && state.doc.line(line.number - 1).text.trim() ? '\n' : '';
  view.dispatch({ changes: { from: line.from, to: line.to, insert }, selection: { anchor: line.from + insert.length }, userEvent: 'input' });
  return true;
}

function toggleCurrent(view: EditorView): boolean {
  const { state } = view;
  if (!enabled(view) || state.selection.ranges.length !== 1 || completionStatus(state)) return false;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  const task = /^([ \t]*(?:[-+*]|\d+[.)])[ \t]+\[)([ xX])\](?:[ \t]|$)/.exec(line.text);
  if (task && to <= line.to && activeBlocks(state)?.siblings.some(block => block.from === line.from && block.kind === 'ListItem')) {
    const at = line.from + task[1].length;
    view.dispatch({ changes: { from: at, to: at + 1, insert: task[2] === ' ' ? 'x' : ' ' }, userEvent: 'input.toggle' });
    return true;
  }
  const toggle = state.field(toggleField, false)?.blocks.find(b => from >= b.from && to <= b.to);
  if (!toggle) return false;
  toggleFoldAt(view, toggle.from);
  return true;
}

function selected(view: EditorView): boolean {
  return view.state.field(blockAnchor) != null;
}

function command(run: (view: EditorView, range: BlockRange) => boolean, selectedOnly = false): Command {
  return view => {
    if (!enabled(view) || (selectedOnly && !selected(view)) || completionStatus(view.state)) return false;
    const range = activeBlocks(view.state);
    return range ? run(view, range) : false;
  };
}

function exit(view: EditorView, range: BlockRange): boolean {
  view.dispatch({ selection: { anchor: view.state.doc.lineAt(bounds(range).from).to }, userEvent: 'select', scrollIntoView: true });
  return true;
}

function step(direction: number, extend: boolean): Command {
  return command((view, range) => {
    const { siblings, first, last } = range;
    const start = view.state.field(blockAnchor) === siblings[first].from ? first : last;
    const head = (start === first ? last : first) + direction;
    if (!siblings[head]) return true;
    const anchor = extend ? start : head;
    selectBlocks(view, { siblings, first: Math.min(anchor, head), last: Math.max(anchor, head) }, anchor);
    return true;
  }, true);
}

function move(direction: number, selectedOnly = false): Command {
  return command((view, range) => moveBlocks(view, range, direction < 0 ? range.first - 1 : range.last + 2), selectedOnly);
}

function nest(out: boolean): Command {
  return command((view, range) => {
    const { from, to } = bounds(range);
    if (!selected(view) && range.siblings[range.first].kind === 'ListItem' && to === view.state.doc.lineAt(from).to) return false;
    return nestBlocks(view, range, out) || selected(view);
  });
}

function extendTo(range: BlockRange, target: BlockRange): BlockRange | null {
  if (range.siblings !== target.siblings) return null;
  return { siblings: range.siblings, first: Math.min(range.first, target.first), last: Math.max(range.last, target.last) };
}

class BlockControls {
  private handle = document.createElement('button');
  private guide = document.createElement('div');
  private hovered: BlockRange | null = null;
  private menu?: MenuHandle;
  private gesture?: AbortController;
  private events = new AbortController();

  constructor(private view: EditorView) {
    const { handle, guide } = this;
    handle.type = 'button';
    handle.tabIndex = -1;
    handle.className = 'folio-block-handle';
    handle.setAttribute('aria-haspopup', 'menu');
    guide.className = 'folio-block-guide';
    handle.hidden = guide.hidden = true;
    view.dom.append(handle, guide);
    const { signal } = this.events;
    view.scrollDOM.addEventListener('mousemove', this.hover, { signal });
    view.scrollDOM.addEventListener('mousedown', this.margin, { capture: true, signal });
    view.dom.addEventListener('mouseleave', this.leave, { signal });
    view.scrollDOM.addEventListener('scroll', this.leave, { signal });
    handle.addEventListener('mousedown', this.press, { signal });
    handle.addEventListener('click', event => {
      if (event.detail === 0 && this.hovered) this.open(this.hovered);
    }, { signal });
  }

  private at(y: number): BlockRange | null {
    const line = this.view.lineBlockAtHeight(y - this.view.documentTop);
    if (y < this.view.documentTop + line.top || y > this.view.documentTop + line.bottom) return null;
    return blockAt(pageBlocks(this.view.state), line.from);
  }

  private leave = () => {
    if (!this.gesture && !this.menu) {
      this.hovered = null;
      this.handle.hidden = true;
    }
  };

  private hover = (event: MouseEvent) => {
    if (this.gesture || this.menu || event.buttons || !enabled(this.view)) return;
    const target = event.target as HTMLElement;
    if (target.closest('.folio-title-slot, .folio-editor__backlinks, input, textarea, [contenteditable=true]:not(.cm-content)')) return this.leave();
    const block = this.at(event.clientY);
    if (!block) return this.leave();
    if (this.hovered && bounds(this.hovered).from === bounds(block).from) return;
    const view = this.view;
    const box = view.dom.getBoundingClientRect();
    const content = view.contentDOM.getBoundingClientRect();
    const line = view.lineBlockAt(bounds(block).from);
    const y = view.documentTop + line.top;
    this.hovered = block;
    this.handle.title = t('block.menu');
    this.handle.setAttribute('aria-label', this.handle.title);
    this.handle.style.left = Math.max(0, content.left - box.left) + 'px';
    this.handle.style.top = Math.max(view.scrollDOM.getBoundingClientRect().top, y + Math.min(10, (line.height - 24) / 2)) - box.top + 'px';
    this.handle.hidden = false;
  };

  private margin = (event: MouseEvent) => {
    if (event.button || event.detail > 1 || event.altKey || event.metaKey || event.ctrlKey || !enabled(this.view)) return;
    if (event.target !== this.view.scrollDOM && event.target !== this.view.contentDOM && !(event.target as HTMLElement).classList.contains('cm-line')) return;
    const rect = this.view.contentDOM.getBoundingClientRect();
    const scroll = this.view.scrollDOM;
    if (event.clientX >= scroll.getBoundingClientRect().left + scroll.clientWidth) return;
    if (event.clientX > rect.left + 18 && event.clientX < rect.right - 18) return;
    const range = this.at(event.clientY);
    if (range) this.track(event, range, false);
  };

  private press = (event: MouseEvent) => {
    if (event.button || !this.hovered || !enabled(this.view)) return;
    const current = selected(this.view) && activeBlocks(this.view.state);
    const { from, to } = bounds(this.hovered);
    const range = current && from >= bounds(current).from && to <= bounds(current).to ? current : this.hovered;
    this.track(event, range, true);
  };

  private track(event: MouseEvent, range: BlockRange, drag: boolean) {
    const { view } = this;
    event.preventDefault();
    event.stopPropagation();
    this.menu?.close();
    const current = activeBlocks(view.state);
    if (event.shiftKey && current) {
      selectBlocks(view, extendTo(current, range) ?? range);
      view.focus();
      return;
    }
    this.cancel();
    this.gesture = new AbortController();
    const { signal } = this.gesture;
    let moved = false;
    let drop: Command | null = null;
    const movePointer = (e: MouseEvent) => {
      if (!moved && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 4) return;
      e.preventDefault();
      if (!moved) {
        moved = true;
        selectBlocks(view, range, range.first, false);
        view.focus();
      }
      const target = this.at(e.clientY);
      drop = null;
      this.guide.hidden = true;
      if (!drag) {
        if (!target) return;
        const extended = extendTo(range, target);
        if (extended) selectBlocks(view, extended, range.first, false);
        return;
      }
      const rect = view.scrollDOM.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;
      const box = view.dom.getBoundingClientRect();
      const content = view.contentDOM.getBoundingClientRect();
      const left = e.clientX < content.left + 54;
      const right = e.clientX > content.right - 54;
      if (target && content.width > 160 && (left || right) && e.clientX > content.left && e.clientX < content.right) {
        drop = columnDrop(view.state, range, target, left);
        if (drop) {
          const line = view.lineBlockAt(bounds(target).from);
          this.guide.style.left = (left ? content.left + 21 : content.right - 24) - box.left + 'px';
          this.guide.style.width = '3px';
          this.guide.style.height = line.height + 'px';
          this.guide.style.top = view.documentTop + line.top - box.top + 'px';
          this.guide.hidden = false;
          return;
        }
      }
      const pos = view.lineBlockAtHeight(e.clientY - view.documentTop).from;
      const next = range.siblings.findIndex(block => block.to >= pos);
      const index = next < 0 ? range.siblings.length - 1 : next;
      const block = target ? target.siblings[target.first] : range.siblings[index];
      const top = view.documentTop + view.lineBlockAt(block.from).top;
      const bottom = view.documentTop + view.lineBlockAt(block.to).bottom;
      const after = e.clientY >= (top + bottom) / 2;
      if (target && target.siblings !== range.siblings) {
        drop = levelDrop(view.state, range, target, after);
        if (!drop) return;
      } else {
        const slot = index + Number(after);
        if (slot >= range.first && slot <= range.last + 1) return;
        drop = editor => moveBlocks(editor, range, slot);
      }
      this.guide.style.left = content.left - box.left + 24 + 'px';
      this.guide.style.width = content.width - 48 + 'px';
      this.guide.style.height = '3px';
      this.guide.style.top = (after ? bottom : top) - box.top + 'px';
      this.guide.hidden = false;
    };
    window.addEventListener('mousemove', movePointer, { signal });
    window.addEventListener('mouseup', e => {
      if (moved) movePointer(e);
      this.cancel();
      if (!enabled(view)) return;
      if (drag && !moved) this.open(range);
      else if (drag && drop) drop(view);
      else if (!moved) {
        selectBlocks(view, range);
        view.focus();
      }
    }, { signal });
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.cancel();
      }
    }, { capture: true, signal });
    window.addEventListener('blur', this.cancel, { signal });
  }

  private cancel = () => {
    this.gesture?.abort();
    this.gesture = undefined;
    this.guide.hidden = true;
  };

  open(range: BlockRange, types = false): boolean {
    const { view } = this;
    if (!enabled(view)) return false;
    const { first, last, siblings } = range;
    const content = view.contentDOM.getBoundingClientRect();
    const y = Math.max(view.scrollDOM.getBoundingClientRect().top, view.documentTop + view.lineBlockAt(siblings[first].from).top);
    selectBlocks(view, range, first, false);
    view.focus();
    const action = (fn: () => void) => () => {
      if (!enabled(view) || !selected(view)) return;
      fn();
      view.focus();
    };
    const entries: MenuEntry[] = [];
    if (types) {
      for (const type of conversions) {
        entries.push({ label: t('slash.' + type + '.name'), onSelect: action(() => convertBlocks(view, range, type)) });
      }
    } else {
      if (siblings.slice(first, last + 1).every(item => canConvert(view.state, item))) {
        entries.push({ label: t('block.convert'), icon: 'text', onSelect: () => this.open(range, true) });
      }
      if (syncTarget(view.state, range)) {
        entries.push({ label: t('block.sync'), icon: 'duplicate', onSelect: action(() => void copySyncedBlock(view, range)) });
      }
      entries.push({ label: t('block.duplicate'), icon: 'duplicate', onSelect: action(() => duplicateBlocks(view, range)) });
      if (first > 0) entries.push({ label: t('block.up'), icon: 'up', onSelect: action(() => moveBlocks(view, range, first - 1)) });
      if (last + 1 < siblings.length) entries.push({ label: t('block.down'), icon: 'down', onSelect: action(() => moveBlocks(view, range, last + 2)) });
      entries.push('separator', { label: t('block.delete'), icon: 'trash', danger: true, onSelect: action(() => deleteBlocks(view, range)) });
    }
    this.menu = openMenu({
      x: content.left + 22, y, ariaLabel: t(types ? 'block.convert' : 'block.menu'), items: entries,
      returnFocusTo: view.contentDOM, onClose: () => { this.menu = undefined; this.leave(); },
    });
    return true;
  }

  update(update: ViewUpdate) {
    if (update.docChanged || !enabled(update.view) ||
        update.startState.facet(pageContextFacet).pageId !== update.state.facet(pageContextFacet).pageId) {
      this.cancel();
      this.menu?.close();
      this.leave();
    }
  }

  destroy() {
    this.cancel();
    this.events.abort();
    this.menu?.close();
    this.handle.remove();
    this.guide.remove();
  }
}

const controls = ViewPlugin.fromClass(BlockControls);

export const blockEditing: Extension = [
  blockAnchor,
  controls,
  EditorView.inputHandler.of((view, from, to, text) => text === ' ' && startBlock(view, from, to)),
  EditorView.decorations.compute([blockAnchor, 'selection', 'doc'], state => {
    if (state.field(blockAnchor) == null) return Decoration.none;
    const { from, to } = state.selection.main;
    const mark = Decoration.line({ class: 'folio-selected-line' });
    const lines = [];
    const last = state.doc.lineAt(to).number;
    for (let n = state.doc.lineAt(from).number; n <= last; n++) lines.push(mark.range(state.doc.line(n).from));
    return Decoration.set(lines);
  }),
  EditorView.editorAttributes.compute([blockAnchor], state => ({ class: state.field(blockAnchor) == null ? '' : 'folio-block-selection' })),
  Prec.high(keymap.of([
    { key: 'Escape', run: command((view, range) => {
      if (selected(view)) return exit(view, range);
      selectBlocks(view, range);
      return true;
    }) },
    { key: 'Mod-a', run: command((view, range) => {
      if (selected(view)) return false;
      selectBlocks(view, range);
      return true;
    }) },
    { key: 'Mod-/', run: command((view, range) => view.plugin(controls)?.open(range) ?? false) },
    { key: 'Mod-d', run: command(duplicateBlocks) },
    { key: 'Alt-ArrowUp', run: move(-1) },
    { key: 'Alt-ArrowDown', run: move(1) },
    { key: 'Mod-Shift-ArrowUp', run: move(-1, true) },
    { key: 'Mod-Shift-ArrowDown', run: move(1, true) },
    { key: 'Tab', run: nest(false) },
    { key: 'Shift-Tab', run: nest(true) },
  ])),
  Prec.highest(keymap.of([
    { key: 'Mod-Enter', run: toggleCurrent },
    { key: 'Shift-Enter', run: command((view, range) => {
      const { state } = view;
      const { head, empty } = state.selection.main;
      const line = state.doc.lineAt(head);
      const indent = /^\u2003*/.exec(line.text)![0];
      if (!empty || range.siblings[range.first].kind !== 'Paragraph' || head <= line.from + indent.length) return false;
      const insert = '  \n' + indent;
      view.dispatch({
        changes: { from: head, insert }, selection: { anchor: head + insert.length },
        userEvent: 'input', scrollIntoView: true,
      });
      return true;
    }) },
    { key: 'ArrowUp', run: step(-1, false) },
    { key: 'ArrowDown', run: step(1, false) },
    { key: 'Shift-ArrowUp', run: step(-1, true) },
    { key: 'Shift-ArrowDown', run: step(1, true) },
    { key: 'Enter', run: command(exit, true) },
    { key: 'Enter', run: leaveEmptyTask },
    { key: 'Backspace', run: command(deleteBlocks, true) },
    { key: 'Delete', run: command(deleteBlocks, true) },
  ])),
];
