import { StateEffect, StateField } from '@codemirror/state';
import { EditorView, showTooltip, type Tooltip } from '@codemirror/view';
import { editorServicesFacet } from './editor-services';
import { t } from './i18n';
import { isLive, pageContextFacet } from './live-preview';
import { clearPageIndex } from './page-index';
import { showToast } from './toast';
import { wikilinkMarkdown } from './wikilink';

interface Request {
  from: number;
  to: number;
  pageId: string;
  spacing?: { before: string; after: string };
  create: Tooltip['create'];
  pending: boolean;
}

const setRequest = StateEffect.define<Request | null>();

export const subpage = StateField.define<Request | null>({
  create: () => null,
  update(current, tr) {
    for (const effect of tr.effects) if (effect.is(setRequest)) return effect.value;
    if (!current) return null;
    if (tr.reconfigured && (tr.state.readOnly || !isLive(tr.state) || tr.state.facet(pageContextFacet).pageId !== current.pageId)) return null;
    if (!tr.docChanged) return current;
    if (tr.changes.touchesRange(current.from, current.to)) return null;
    return { ...current, from: tr.changes.mapPos(current.from, 1), to: tr.changes.mapPos(current.to, -1) };
  },
  provide: field => showTooltip.from(field, request => request && !request.pending ? {
    pos: request.from, arrow: true, create: request.create,
  } : null),
});

function canCreate(view: EditorView): boolean {
  const { state } = view;
  const context = state.facet(pageContextFacet);
  return isLive(state) && !state.readOnly && state.facet(EditorView.editable) && !context.shareToken && !!context.pageId;
}

export function askForTitle(view: EditorView, from: number, to: number, spacing?: Request['spacing']) {
  if (!canCreate(view) || view.state.field(subpage)?.pending) return;
  const { pageId } = view.state.facet(pageContextFacet);
  const request: Request = { from, to, pageId, spacing, pending: false, create: editor => titleForm(editor, request) };
  view.dispatch({ effects: setRequest.of(request) });
}

function titleForm(view: EditorView, request: Request) {
  const dom = document.createElement('form');
  dom.className = 'folio-subpage';
  const input = document.createElement('input');
  input.placeholder = t('block.pageTitle');
  input.setAttribute('aria-label', input.placeholder);
  input.required = true;
  const submit = document.createElement('button');
  submit.textContent = t('block.create');
  dom.append(input, submit);
  const cancel = () => {
    if (view.state.field(subpage)?.create === request.create) view.dispatch({ effects: setRequest.of(null) });
  };
  dom.addEventListener('keydown', event => {
    event.stopPropagation();
    // The input method's own key: it confirms or cancels the text being composed.
    if (event.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
      view.focus();
    }
  });
  dom.addEventListener('focusout', event => {
    if (!dom.contains(event.relatedTarget as Node | null)) queueMicrotask(() => {
      if (dom.isConnected && !dom.contains(document.activeElement)) cancel();
    });
  });
  dom.addEventListener('submit', event => {
    event.preventDefault();
    const title = input.value.trim();
    if (title && !submit.disabled) {
      submit.disabled = true;
      void createSubpage(view, request, title);
    }
  });
  return { dom, mount: () => queueMicrotask(() => { if (dom.isConnected) input.focus(); }) };
}

async function createSubpage(view: EditorView, request: Request, title: string) {
  const current = view.state.field(subpage);
  if (!canCreate(view) || current?.create !== request.create || current.pending) return;
  view.dispatch({ effects: setRequest.of({ ...current, pending: true }) });
  view.focus();
  const services = view.state.facet(editorServicesFacet);
  const created = await services.createChildPage({ title, markdown: '' }).catch(() => null);
  if (!view.dom.isConnected) return;
  const target = view.state.field(subpage);
  const ctx = view.state.facet(pageContextFacet);
  if (!target || target.create !== request.create || ctx.pageId !== request.pageId || !canCreate(view)) {
    if (created) showToast(view, t('block.unlinked'));
    return;
  }
  if (!created) {
    view.dispatch({ effects: setRequest.of(null) });
    showToast(view, t('pasteChooser.failed'));
    return;
  }
  clearPageIndex();
  const link = wikilinkMarkdown(ctx.pagePath, { ...created, kind: 'doc' });
  const insert = target.spacing ? target.spacing.before + link + target.spacing.after : link;
  const follow = view.hasFocus && view.state.selection.main.empty && view.state.selection.main.head === target.to;
  view.dispatch({
    changes: { from: target.from, to: target.to, insert },
    effects: setRequest.of(null), userEvent: 'input.complete',
  });
  if (follow) services.openPage?.(`/s/${encodeURIComponent(ctx.space)}/p/${encodeURIComponent(created.id)}`);
}
