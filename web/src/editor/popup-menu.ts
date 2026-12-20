/**
 * One small plain-DOM dropdown, shared by everything in the table grid that
 * needs one (round 21): the column and row `…` handles, and the mini-slash a
 * cell opens on `/`.
 *
 * It renders into `<body>` with fixed positioning for the same reason the emoji
 * popover does — the grid lives inside an `overflow-x: auto` scroller, and a
 * menu positioned inside that box would be clipped the moment it reached past
 * an edge. Widths are clamped against `--folio-ed-popmax` in editor.css.
 */
import { t } from './i18n';
import { createIcon, type IconName } from './icons';

export interface MenuItem {
  label: string;
  icon?: IconName;
  badge?: string;
  description?: string;
  keywords?: string;
  section?: string;
  /** Right-hand marker for a state item (the current column alignment). */
  selected?: boolean;
  /** Renders in the danger colour — deletions. */
  danger?: boolean;
  /** Tints the icon with a named colour (editor.css `data-tone`) — the callout kinds. */
  tone?: string;
  onSelect(): void;
}

/** One colour in a swatch row. `className` is what paints it. */
export interface MenuSwatch {
  label: string;
  className: string;
  selected?: boolean;
  onSelect(): void;
}

/**
 * A labelled strip of colour swatches inside the menu (round 17: the cell
 * background palette). It exists so eight colours cost one menu row instead of
 * eight — a column menu already carries alignment, insertion and deletion, and
 * a submenu would have been a new kind of thing to build and maintain.
 */
export interface MenuSwatchRow {
  kind: 'swatches';
  label: string;
  items: readonly MenuSwatch[];
}

/** What a custom row can do with the menu that hosts it. */
export interface MenuCustomApi {
  /**
   * Adds a focusable control to the menu's keyboard order (arrows / Enter work like on any item).
   * `keepOpen` leaves the menu up after the action; otherwise it closes first, as for an item.
   */
  register(button: HTMLButtonElement, onSelect: () => void, options?: { keepOpen?: boolean }): void;
  close(): void;
}

/** A row the caller draws itself (the callout's emoji + colour controls): `render` fills `host`. */
export interface MenuCustomRow {
  kind: 'custom';
  render(host: HTMLElement, api: MenuCustomApi): void;
}

export type MenuEntry = MenuItem | MenuSwatchRow | MenuCustomRow | 'separator';

export interface MenuOptions {
  /** Viewport coordinates the menu should hang off. */
  x: number;
  y: number;
  /**
   * Where the menu's bottom edge sits when there is no room below `y` and it flips upward. Defaults to `y`, which is
   * right for a menu hanging off a point; an anchor with height (an open cell field) passes its top edge, or the flipped
   * menu would land on top of the anchor.
   */
  flipY?: number;
  ariaLabel: string;
  variant?: 'blocks' | 'insert';
  items: readonly MenuEntry[];
  /**
   * Whether the menu takes focus. The cell mini-slash must not: taking focus
   * would blur the cell's textarea, which commits and re-renders the grid out
   * from under the menu. That one drives itself from the field's own keys.
   */
  takeFocus?: boolean;
  /**
   * Where Escape sends focus when the element that had it at open time is gone
   * or was the page itself (a mouse press on a table-bar button leaves focus
   * on the body, or the bar re-renders): the editor, so typing goes on there.
   */
  returnFocusTo?: HTMLElement;
  onClose?(): void;
}

/** Remote control for a menu that does not hold focus itself. */
export interface MenuHandle {
  close(): void;
  /** Step the highlight; wraps around. */
  move(delta: number): void;
  /** Run the highlighted item (and close). */
  choose(): void;
}

/** Keep a fixed-position panel inside the viewport. */
function place(dom: HTMLElement, x: number, y: number, flipY: number = y): void {
  dom.style.left = '0px';
  dom.style.top = '0px';
  const rect = dom.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
  const below = y + rect.height + 8 <= window.innerHeight;
  dom.style.left = `${Math.round(left)}px`;
  dom.style.top = `${Math.round(below ? y : Math.max(8, flipY - rect.height - 8))}px`;
}

/** Open the menu. Closing happens on Escape, an outside click, scroll or resize. */
export function openMenu({
  x,
  y,
  flipY,
  ariaLabel,
  variant,
  items,
  takeFocus = true,
  returnFocusTo,
  onClose,
}: MenuOptions): MenuHandle {
  const dom = document.createElement('div');
  dom.className = 'folio-tablemenu';
  if (variant) dom.dataset.variant = variant;
  dom.setAttribute('role', 'menu');
  dom.setAttribute('aria-label', ariaLabel);
  dom.style.position = 'fixed';
  dom.style.zIndex = '1200';

  // Where focus was when the menu opened (the editor, usually: the table bar
  // keeps it there). Escape gives it back; it used to be left on the removed
  // menu, so typing went nowhere until the next click.
  const returnFocus = takeFocus && document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;

  const search = variant === 'insert' ? document.createElement('input') : null;
  if (search) {
    search.type = 'text';
    search.name = 'block-filter';
    search.placeholder = ariaLabel;
    search.setAttribute('aria-label', ariaLabel);
    search.autocomplete = 'off';
    dom.appendChild(search);
  }
  const buttons: HTMLButtonElement[] = [];
  /** Parallel to `buttons` — what each one does, swatches included. */
  const actions: (() => void)[] = [];
  let active = 0;

  const highlight = () => {
    buttons.forEach((button, index) => {
      button.dataset.active = index === active ? 'true' : 'false';
    });
    if (takeFocus) (search ?? buttons[active])?.focus({ preventScroll: true });
    if (variant && dom.scrollHeight > dom.clientHeight) buttons[active]?.scrollIntoView({ block: 'nearest' });
  };

  /** Close before acting: the action usually rewrites the document, which
      throws this menu's anchor away. */
  const run = (onSelect: () => void) => {
    dispose();
    onSelect();
  };

  const wire = (button: HTMLButtonElement, onSelect: () => void) => {
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      run(onSelect);
    });
    if (variant) {
      const index = buttons.length;
      button.addEventListener('mousemove', () => {
        if (index === active) return;
        active = index;
        highlight();
      });
    }
    buttons.push(button);
    actions.push(onSelect);
  };

  const headings: HTMLElement[] = [];
  for (const entry of items) {
    if (entry === 'separator') {
      const rule = document.createElement('div');
      rule.className = 'folio-tablemenu__sep';
      dom.appendChild(rule);
      continue;
    }

    if ('kind' in entry && entry.kind === 'custom') {
      const host = document.createElement('div');
      entry.render(host, {
        register(button, onSelect, options) {
          button.addEventListener('mousedown', (event) => event.preventDefault());
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (options?.keepOpen) onSelect();
            else run(onSelect);
          });
          buttons.push(button);
          actions.push(onSelect);
        },
        close: () => dispose(),
      });
      dom.appendChild(host);
      continue;
    }

    if ('kind' in entry) {
      const row = document.createElement('div');
      row.className = 'folio-tablemenu__swatches';
      const caption = document.createElement('span');
      caption.className = 'folio-tablemenu__caption';
      caption.textContent = entry.label;
      row.appendChild(caption);

      const strip = document.createElement('div');
      strip.className = 'folio-tablemenu__strip';
      for (const swatch of entry.items) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `folio-tablemenu__swatch ${swatch.className}`;
        button.setAttribute('role', 'menuitem');
        button.title = swatch.label;
        button.setAttribute('aria-label', swatch.label);
        if (swatch.selected) button.dataset.selected = 'true';
        wire(button, swatch.onSelect);
        strip.appendChild(button);
      }
      row.appendChild(strip);
      dom.appendChild(row);
      continue;
    }

    if (entry.section && entry.section !== headings.at(-1)?.textContent) {
      const heading = document.createElement('div');
      heading.className = 'folio-tablemenu__heading';
      heading.textContent = entry.section;
      headings.push(heading);
      dom.appendChild(heading);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'folio-tablemenu__item';
    button.setAttribute('role', 'menuitem');
    if (entry.danger) button.dataset.danger = 'true';
    if (entry.selected) button.dataset.selected = 'true';
    if (entry.tone) button.dataset.tone = entry.tone;
    if (search) button.dataset.keywords = (entry.label + ' ' + (entry.keywords ?? '')).toLowerCase();
    if (entry.icon) button.appendChild(createIcon(entry.icon, entry.badge));
    const label = document.createElement('span');
    label.className = 'folio-tablemenu__label';
    label.textContent = entry.label;
    if (entry.description) {
      const description = document.createElement('small');
      description.textContent = entry.description;
      label.appendChild(description);
    }
    button.appendChild(label);
    wire(button, entry.onSelect);
    dom.appendChild(button);
  }

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('mousedown', onOutside, true);
    window.removeEventListener('resize', dispose);
    window.removeEventListener('scroll', onScroll, true);
    dom.remove();
    onClose?.();
  };

  function onScroll(event: Event): void {
    if (!(event.target instanceof Node && dom.contains(event.target))) dispose();
  }

  function onOutside(event: MouseEvent): void {
    if (!dom.contains(event.target as Node)) dispose();
  }

  const empty = search ? document.createElement('div') : null;
  if (empty) {
    empty.className = 'folio-tablemenu__empty';
    empty.setAttribute('role', 'status');
    empty.textContent = t('find.noResults');
    empty.hidden = true;
    dom.appendChild(empty);
  }
  search?.addEventListener('input', () => {
    const needle = search.value.trim().toLowerCase();
    for (const heading of headings) heading.hidden = !!needle;
    for (const button of buttons) button.hidden = !button.dataset.keywords?.includes(needle);
    active = buttons.findIndex(button => !button.hidden);
    if (empty) empty.hidden = active !== -1;
    dom.scrollTop = 0;
    place(dom, x, y, flipY);
    highlight();
  });

  dom.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (search && event.key === 'Tab') {
      dispose();
      return;
    }
    if (event.target === search && event.key === 'Enter') {
      event.preventDefault();
      if (actions[active]) run(actions[active]);
      return;
    }
    if (event.target === search && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dispose();
      // A button that opened the menu is not where typing goes; the editor is.
      const keep = returnFocus?.isConnected && !(returnFocusTo && returnFocus instanceof HTMLButtonElement);
      const target = keep ? returnFocus : returnFocusTo?.isConnected ? returnFocusTo : null;
      if (target && (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected)) {
        target.focus({ preventScroll: true });
      }
      return;
    }
    if (buttons.length === 0) return;
    // Rows of controls (the colour dots) also answer to Left / Right.
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      move(event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1);
    }
  });

  const move = (delta: number) => {
    if (active < 0 || !buttons.some(button => !button.hidden)) return;
    do {
      active = (active + delta + buttons.length) % buttons.length;
    } while (buttons[active].hidden);
    highlight();
  };

  document.addEventListener('mousedown', onOutside, true);
  window.addEventListener('resize', dispose);
  // Capture phase: the editor's own scroller doesn't bubble scroll events.
  window.addEventListener('scroll', onScroll, true);

  document.body.appendChild(dom);
  if (variant) {
    const space = Math.max(window.innerHeight - y - 8, (flipY ?? y) - 16);
    dom.style.maxHeight = Math.min(390, space) + 'px';
  }
  place(dom, x, y, flipY);
  highlight();

  return {
    close: dispose,
    move,
    choose() {
      const action = actions[active];
      if (action) run(action);
    },
  };
}
