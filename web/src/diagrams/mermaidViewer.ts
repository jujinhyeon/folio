/**
 * A drawn Mermaid diagram over the whole window, to read a large one closely.
 * The wheel, a pinch, the buttons and the + - 0 keys zoom; a drag and the arrow
 * keys move; Escape and the close button go back to the page.
 *
 * Plain DOM in a modal `<dialog>`: the reading view (MermaidBlock) and the
 * CodeMirror widget of live edit (editor/mermaid-widgets.tsx) both open it, and
 * the browser keeps the focus in it and gives it back.
 */
import i18next from 'i18next';
import './i18n/register';
import './mermaidViewer.css';

/** The element that holds the drawn diagram, and nothing else. */
export const MERMAID_DIAGRAM_ATTRIBUTE = 'data-mermaid-diagram';

const MAX_SCALE = 8;
/** A small diagram is not blown up to the size of the window. */
const MAX_FIT = 2;
const BUTTON_STEP = 1.25;
const MOVE_STEP = 60;
/** How far a press may move and still be a click, on a link of the diagram. */
const CLICK_SLOP = 4;
const PADDING = 32;

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  zoomOut: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16', 'm21 21-4.3-4.3', 'M8 11h6'],
  zoomIn: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16', 'm21 21-4.3-4.3', 'M11 8v6', 'M8 11h6'],
  fit: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
  close: ['M18 6 6 18', 'M6 6l12 12'],
};

function button(icon: keyof typeof ICONS, run: () => void): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  const label = i18next.t(`diagrams:mermaid.${icon}`);
  node.setAttribute('aria-label', label);
  node.title = label;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICONS[icon]) svg.appendChild(document.createElementNS(SVG_NS, 'path')).setAttribute('d', d);
  node.append(svg);
  node.addEventListener('click', run);
  return node;
}

/** The diagram with ids of its own: its styles and arrowheads are found by id, and the page keeps the original. */
function copyOf(svg: SVGSVGElement): SVGSVGElement {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const { id } = svg;
  if (!id) return copy;
  const rename = (text: string) => text.replaceAll(id, `${id}-viewer`);
  for (const node of [copy, ...copy.querySelectorAll('*')]) {
    for (const attribute of Array.from(node.attributes)) {
      if (attribute.value.includes(id)) attribute.value = rename(attribute.value);
    }
    if (node.localName === 'style') node.textContent = rename(node.textContent ?? '');
  }
  return copy;
}

/** Opens the diagram drawn inside `root`. Returns whether there is one. */
export function openMermaidViewer(root: Element): boolean {
  const drawn = root.querySelector<SVGSVGElement>(`[${MERMAID_DIAGRAM_ATTRIBUTE}] > svg`);
  if (!drawn) return false;
  const box = drawn.viewBox?.baseVal;
  const shown = drawn.getBoundingClientRect();
  const width = box?.width || shown.width || 1;
  const height = box?.height || shown.height || 1;

  const svg = copyOf(drawn);
  svg.removeAttribute('height');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.style.maxWidth = 'none';

  const dialog = document.createElement('dialog');
  dialog.className = 'folio-mermaid-viewer';
  dialog.setAttribute('aria-label', i18next.t('diagrams:mermaid.fullscreen'));
  const canvas = document.createElement('div');
  canvas.className = 'folio-mermaid-viewer__canvas';
  // The keys move the diagram from here, and a reader hears that it is one.
  canvas.tabIndex = 0;
  const stage = document.createElement('div');
  stage.className = 'folio-mermaid-viewer__stage';
  stage.append(svg);
  canvas.append(stage);

  const view = { scale: 1, x: 0, y: 0 };
  let fitted = 1;
  let atFit = true;
  const percent = document.createElement('output');
  const apply = () => {
    stage.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    percent.textContent = `${Math.round(view.scale * 100)}%`;
  };
  const fit = () => {
    const { clientWidth, clientHeight } = canvas;
    const scale = Math.min((clientWidth - 2 * PADDING) / width, (clientHeight - 2 * PADDING) / height, MAX_FIT);
    fitted = scale > 0 ? scale : 1;
    Object.assign(view, { scale: fitted, x: (clientWidth - width * fitted) / 2, y: (clientHeight - height * fitted) / 2 });
    atFit = true;
    apply();
  };
  /** Zooms with the point of the window under `x`, `y` in its place. */
  const zoomAt = (factor: number, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) => {
    const scale = Math.min(Math.max(MAX_SCALE, fitted), Math.max(Math.min(fitted, 1) / 2, view.scale * factor));
    const ratio = scale / view.scale;
    Object.assign(view, { scale, x: x - (x - view.x) * ratio, y: y - (y - view.y) * ratio });
    atFit = false;
    apply();
  };
  const moveBy = (x: number, y: number) => {
    view.x += x;
    view.y += y;
    atFit = false;
    apply();
  };

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const line = event.deltaMode === 1 ? 16 : 1;
    // A pinch on a trackpad arrives as a wheel with Ctrl, in small steps. The graph zooms the same way.
    zoomAt(Math.exp(-event.deltaY * line * (event.ctrlKey ? 0.01 : 0.0015)), event.clientX, event.clientY);
  }, { passive: false });

  const pointers = new Map<number, { x: number; y: number }>();
  let travelled = 0;
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (!pointers.size) travelled = 0;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  });
  canvas.addEventListener('pointermove', (event) => {
    const from = pointers.get(event.pointerId);
    if (!from) return;
    const to = { x: event.clientX, y: event.clientY };
    const [other] = Array.from(pointers).filter(([id]) => id !== event.pointerId).map(([, at]) => at);
    pointers.set(event.pointerId, to);
    travelled += Math.hypot(to.x - from.x, to.y - from.y);
    if (travelled > CLICK_SLOP && canvas.setPointerCapture && !canvas.hasPointerCapture(event.pointerId)) canvas.setPointerCapture(event.pointerId);
    if (!other) {
      moveBy(to.x - from.x, to.y - from.y);
      return;
    }
    const before = Math.hypot(from.x - other.x, from.y - other.y);
    // Half of the step: the middle of two fingers moves half as far as one of them.
    moveBy((to.x - from.x) / 2, (to.y - from.y) / 2);
    if (before > 0) zoomAt(Math.hypot(to.x - other.x, to.y - other.y) / before, (to.x + other.x) / 2, (to.y + other.y) / 2);
  });
  const lift = (event: PointerEvent) => pointers.delete(event.pointerId);
  // On the window: a press that moves too little to be a drag can end over the toolbar.
  dialog.addEventListener('pointerup', lift);
  dialog.addEventListener('pointercancel', lift);
  // The end of a drag over a link of the diagram opens nothing.
  canvas.addEventListener('click', (event) => {
    if (travelled > CLICK_SLOP) event.preventDefault();
  }, true);
  canvas.addEventListener('dragstart', (event) => event.preventDefault());

  const keys: Record<string, () => void> = {
    '+': () => zoomAt(BUTTON_STEP),
    '=': () => zoomAt(BUTTON_STEP),
    '-': () => zoomAt(1 / BUTTON_STEP),
    '0': fit,
    ArrowLeft: () => moveBy(MOVE_STEP, 0),
    ArrowRight: () => moveBy(-MOVE_STEP, 0),
    ArrowUp: () => moveBy(0, MOVE_STEP),
    ArrowDown: () => moveBy(0, -MOVE_STEP),
  };
  dialog.addEventListener('keydown', (event) => {
    // The shortcuts of the page and the editor under it do nothing here.
    event.stopPropagation();
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const run = keys[event.key];
    if (!run) return;
    event.preventDefault();
    run();
  });

  const bar = document.createElement('div');
  bar.className = 'folio-mermaid-viewer__bar';
  bar.append(button('zoomOut', () => zoomAt(1 / BUTTON_STEP)), percent, button('zoomIn', () => zoomAt(BUTTON_STEP)), button('fit', fit), button('close', () => dialog.close()));
  dialog.append(canvas, bar);

  // A window that changes size keeps a diagram that fits, and leaves one the reader moved.
  const refit = () => {
    if (atFit) fit();
  };
  window.addEventListener('resize', refit);
  dialog.addEventListener('close', () => {
    window.removeEventListener('resize', refit);
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  canvas.focus();
  fit();
  return true;
}
