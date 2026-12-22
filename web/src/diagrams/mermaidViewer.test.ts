// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { openMermaidViewer } from './mermaidViewer';

const viewer = () => document.querySelector<HTMLDialogElement>('dialog.folio-mermaid-viewer');
const stage = () => viewer()!.querySelector<HTMLElement>('.folio-mermaid-viewer__stage')!;
const canvas = () => viewer()!.querySelector<HTMLElement>('.folio-mermaid-viewer__canvas')!;
const button = (label: string) => viewer()!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const key = (name: string) => canvas().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
const pointer = (type: string, x: number, y: number, pointerId = 1) =>
  canvas().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId, clientX: x, clientY: y }));

beforeAll(() => {
  // jsdom has the element, but not its modal state.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

let root: HTMLElement;
beforeEach(() => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1064);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(864);
  root = document.body.appendChild(document.createElement('div'));
  root.innerHTML = '<button><svg id="icon"></svg></button><div data-mermaid-diagram=""><svg id="m-1" width="100%" viewBox="0 0 500 200">'
    + '<style>#m-1 .node{fill:red}</style><marker id="m-1_arrow"></marker><path marker-end="url(#m-1_arrow)"></path></svg></div>';
  const svg = root.querySelector<SVGSVGElement>('#m-1')!;
  if (!svg.viewBox) Object.defineProperty(svg, 'viewBox', { value: { baseVal: { width: 500, height: 200 } } });
});

afterEach(() => {
  viewer()?.close();
  root.remove();
  vi.restoreAllMocks();
});

it('opens a copy of the diagram fitted to the window, with ids of its own', () => {
  expect(openMermaidViewer(root)).toBe(true);
  const copy = stage().querySelector('svg')!;
  expect(copy.id).toBe('m-1-viewer');
  expect(copy.querySelector('style')!.textContent).toContain('#m-1-viewer .node');
  expect(copy.querySelector('path')!.getAttribute('marker-end')).toBe(`url(#${copy.querySelector('marker')!.id})`);
  expect(document.querySelectorAll('#m-1')).toHaveLength(1);
  // 500 by 200 in a window of 1000 by 800 beside the padding.
  expect(stage().style.transform).toBe('translate(32px, 232px) scale(2)');
});

it('zooms and moves with the buttons, the keys, the wheel and a drag, and fits again', () => {
  openMermaidViewer(root);
  const fitted = stage().style.transform;
  button('Zoom in').click();
  expect(viewer()!.querySelector('output')!.textContent).toBe('250%');
  key('-');
  expect(stage().style.transform).toBe(fitted);
  key('ArrowRight');
  expect(stage().style.transform).toBe('translate(-28px, 232px) scale(2)');
  const wheel = new WheelEvent('wheel', { deltaY: -100, clientX: 0, clientY: 0, bubbles: true, cancelable: true });
  canvas().dispatchEvent(wheel);
  expect(wheel.defaultPrevented).toBe(true);
  expect(viewer()!.querySelector('output')!.textContent).toBe('232%');
  button('Fit the diagram').click();
  expect(stage().style.transform).toBe(fitted);
  pointer('pointerdown', 100, 100);
  pointer('pointermove', 130, 90);
  pointer('pointerup', 130, 90);
  pointer('pointermove', 300, 300);
  expect(stage().style.transform).toBe('translate(62px, 222px) scale(2)');
});

it('lets go of the diagram when a small move ends over the toolbar', () => {
  openMermaidViewer(root);
  pointer('pointerdown', 100, 100);
  pointer('pointermove', 102, 100);
  button('Zoom in').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
  const place = stage().style.transform;
  pointer('pointermove', 300, 300);
  expect(stage().style.transform).toBe(place);
});

it('zooms with two fingers around the middle of them', () => {
  openMermaidViewer(root);
  pointer('pointerdown', 400, 400, 1);
  pointer('pointerdown', 600, 400, 2);
  pointer('pointermove', 700, 400, 2);
  expect(viewer()!.querySelector('output')!.textContent).toBe('300%');
});

it('keeps the keys from the page under it, and leaves nothing behind when it closes', () => {
  const page = vi.fn();
  document.addEventListener('keydown', page);
  openMermaidViewer(root);
  key('k');
  expect(page).not.toHaveBeenCalled();
  document.removeEventListener('keydown', page);
  button('Close').click();
  expect(viewer()).toBeNull();
});

it('opens nothing where no diagram is drawn', () => {
  root.querySelector('[data-mermaid-diagram]')!.replaceChildren();
  expect(openMermaidViewer(root)).toBe(false);
  expect(viewer()).toBeNull();
});
