/**
 * The card that shows a footnote next to its mark. It opens when the pointer
 * rests on the mark, and on a click or a tap, which a touch screen has instead.
 *
 * Like the glossary card (glossaryTooltip.ts) it is a `position: fixed` node in
 * <body>, placed against the viewport: the page scrolls in an `overflow`-clipped
 * container that would cut a card drawn inside it. One card is open at a time.
 * It follows its mark when the page scrolls or the window changes size, and
 * closes once the mark is out of view, on Escape and on a press outside it. A
 * card the pointer opened also closes when the pointer leaves the mark and the
 * card; a click on the mark keeps it. After Escape the mark under the pointer
 * opens nothing until the pointer has left it. A tap outside the card only
 * closes it: in the editor it would also bring up the on-screen keyboard.
 */
import i18next from 'i18next';
import { copyCodeBlock } from './codeBlocks';
import { footnoteName } from './footnotes';
import './i18n/register';

/** Room between the card and its mark, and between the card and the viewport edges. */
const GAP = 6;
/** How long the pointer rests on a mark before its note opens: a pointer that passes over it opens nothing. */
export const HOVER_OPEN_DELAY = 300;
/** How long a card the pointer opened stays after the pointer left, time enough to reach the card. */
export const HOVER_CLOSE_DELAY = 300;

/**
 * Where a mark is, a node and an offset in it, the same for every look at the
 * same mark; and the note it points to, the same for every mark of that note.
 */
export interface MarkSpot { node: Node | null; offset: number; note: string }

function sameSpot(a: MarkSpot | null | undefined, b: MarkSpot | null | undefined): boolean {
  return !!a && !!b && a.node === b.node && a.offset === b.offset && a.note === b.note;
}

const touch = (event: PointerEvent) => event.pointerType === 'touch';

export interface FootnotePopoverOptions {
  /** Where the mark is drawn now, or `null` once it is gone. */
  anchor(): DOMRect | null;
  /** The node the mark is drawn in, or `null` once it is gone. */
  markNode(): Node | null;
  /**
   * Where the mark is, which tells it from the other marks; `null` when the
   * card shows a note the mark does not point to.
   */
  spot(): MarkSpot | null;
  /** Where the mark under a press is, as `spot` tells it: a mark can be drawn in pieces. */
  spotAt?(event: MouseEvent): MarkSpot | null;
  /** The pointer opened the card, and leaving it closes the card. */
  hover?: boolean;
  /** The page the mark is in. */
  page: Element;
  /** Puts the note into the card's body, a `.folio-footnote-tip__body` element. */
  fill(body: HTMLElement): void;
  /** A link of the note was clicked. Without it the link does what it does by itself. */
  onLink?(anchor: HTMLAnchorElement, event: MouseEvent): void;
  onClose?(body: HTMLElement): void;
  /** The element that gets the focus back when Escape closes the card. Given, the card takes the focus. */
  returnFocus?: HTMLElement;
}

interface OpenCard {
  node: HTMLElement;
  spot(): MarkSpot | null;
  close(): void;
  /** Places the card at its mark again. Closes it when the mark is gone, or out of view in a page that is `settled`. */
  follow(within?: DOMRect, settled?: boolean): void;
  /** Keeps a card the pointer opened, while the pointer is on its mark or on it. */
  hold(): void;
  /** Closes a card the pointer opened, unless the pointer comes back in time. */
  release(): void;
  /** Keeps the card until it is closed as a clicked card is. */
  pin(): void;
}

let open: OpenCard | null = null;
/** What tells a page from the others: an embedded page can be mounted again, in a new element. */
export type FootnotePage = string | HTMLElement;
type PageSpot = MarkSpot & { page: FootnotePage };
/** A place of the window, and what is drawn there. */
export type PointerPlace = Pick<PointerEvent, 'target' | 'clientX' | 'clientY'>;
/** A mark under the pointer, and how to open its note. */
export interface HoveredMark { spot: MarkSpot; open(): void }
interface WatchedPage { root: HTMLElement; page: FootnotePage; markAt(place: PointerPlace): HoveredMark | null }

/** The pages that watch the pointer. */
const pages = new Map<Element, WatchedPage>();
/** Where the pointer was seen last, on a page or on the card. */
let last: Pick<PointerPlace, 'clientX' | 'clientY'> | null = null;
/** The mark the pointer is on. */
let hovered: PageSpot | null = null;
/** The mark the pointer rests on, and when its note opens. */
let pending: { mark: PageSpot; root: HTMLElement; open(): void; timer: ReturnType<typeof setTimeout> } | null = null;
/** The mark the pointer was on at Escape: it opens nothing until the pointer leaves it. */
let dismissed: PageSpot | null = null;

/** Whether the last press was made with a finger: a `mousedown` does not tell. */
let finger = false;

function notePress(event: PointerEvent): void {
  finger = touch(event);
}

/** Whether a finger made the press that a `mousedown` or a `click` comes from. */
export const pressedByFinger = (): boolean => finger;

/** How much of the window an on-screen keyboard covers at least; the browser's own bars cover less. */
const KEYBOARD_HEIGHT = 120;

/**
 * Takes the focus from the text when the reader has put the on-screen keyboard
 * away: a tap anywhere brings it back while the text still has the focus. A
 * reader who is typing keeps both.
 */
export function leaveKeyboardAway(): void {
  const focus = document.activeElement;
  const seen = window.visualViewport;
  if (!finger || !(focus instanceof HTMLElement) || !focus.isContentEditable || !seen) return;
  if (window.innerHeight - seen.height * seen.scale < KEYBOARD_HEIGHT) focus.blur();
}

/** What a tap outside the card still reaches: controls, and the marks of other notes. */
const TAPPABLE = 'a[href], button, input, textarea, select, summary, label, [role="button"], [data-footnote]';

/** Ends a press here, with the click that follows it. */
function swallowPress(press: MouseEvent): void {
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  stop(press);
  const done = () => {
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('pointerdown', done, true);
  };
  const onClick = (event: Event) => {
    stop(event);
    done();
  };
  window.addEventListener('click', onClick, true);
  // A press that ends in no click.
  window.addEventListener('pointerdown', done, true);
}

/** Whether the mark seen before is the one seen now. One whose place is gone, with the text drawn anew, is told by its note. */
function sameMark(before: PageSpot | null | undefined, now: PageSpot): boolean {
  if (!before || before.page !== now.page || before.note !== now.note) return false;
  return sameSpot(before, now) || !before.node?.isConnected;
}

/** Whether the page is drawn. One that is mounted again leaves the document before it stops watching. */
const drawn = (root: HTMLElement): boolean => pages.has(root) && root.isConnected;

function cancelHover(): void {
  if (pending) clearTimeout(pending.timer);
  pending = null;
}

/**
 * Takes in what the pointer is on, in a page or in none. Either the pointer
 * moved, or the page moved under it: both can take it off a mark, but a pointer
 * rests only on a mark it moved to.
 */
function see(watched: WatchedPage | null, place: PointerPlace, moved: boolean, pressed = false): void {
  const mark = watched?.markAt(place) ?? null;
  const spot = mark && watched ? { ...mark.spot, page: watched.page } : null;
  hovered = spot;
  if (spot && sameMark(dismissed, spot)) {
    dismissed = spot;
    return;
  }
  // An edit can take the dismissed mark away for a moment, with an embedded page that is mounted again.
  if (moved || dismissed?.node?.isConnected) dismissed = null;
  if (open && sameSpot(open.spot(), spot)) {
    cancelHover();
    open.hold();
    return;
  }
  open?.release();
  // A press that moves selects text, or ends in the click that decides.
  const rest = mark && spot && watched && !pressed ? { mark: spot, root: watched.root, open: mark.open } : null;
  if (rest && pending && sameMark(pending.mark, rest.mark)) {
    Object.assign(pending, rest);
    return;
  }
  // The page of the waiting mark can be away for a moment too.
  if (pending && !moved && !pressed && !drawn(pending.root)) return;
  cancelHover();
  if (!moved || !rest) return;
  pending = {
    ...rest,
    timer: setTimeout(() => {
      const rested = pending;
      cancelHover();
      // A card the keyboard is in stays until the keyboard leaves it.
      if (!rested || !drawn(rested.root) || open?.node.contains(document.activeElement)) return;
      rested.open();
    }, HOVER_OPEN_DELAY),
  };
}

/** Looks again at what is under the pointer once the page moved: the browser does not tell while the pointer stays on one element. */
export function lookUnderPointer(): void {
  if (!last) return;
  const target = document.elementFromPoint?.(last.clientX, last.clientY) ?? null;
  if (open?.node.contains(target)) {
    hovered = null;
    cancelHover();
    open.hold();
    return;
  }
  let node = target;
  while (node && !pages.has(node)) node = node.parentElement;
  see((node && pages.get(node)) ?? null, { target, ...last }, false);
}

let drawing = false;

/** Looks again once every page of a drawing is in: React draws an embedded page before the page around it. */
function lookOnceDrawn(): void {
  if (drawing) return;
  drawing = true;
  queueMicrotask(() => {
    drawing = false;
    // While an embedded page is away, what lies below it is out of its place.
    open?.follow(undefined, false);
    lookUnderPointer();
  });
}

/** Escape, with or without a card open, dismisses the mark under the pointer. */
function escapeHover(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  dismissed = hovered ?? dismissed;
  cancelHover();
}

function viewport(): { width: number; height: number } {
  const root = document.documentElement;
  return { width: root.clientWidth || window.innerWidth, height: root.clientHeight || window.innerHeight };
}

function place(card: HTMLElement, mark: DOMRect): void {
  const box = card.getBoundingClientRect();
  const { width, height } = viewport();
  const left = Math.max(GAP, Math.min(mark.left, width - box.width - GAP));
  // Below the mark, above it when there is no room below, over the text when there is room for neither.
  let top = mark.bottom + GAP;
  if (top + box.height > height - GAP && mark.top - GAP - box.height >= GAP) top = mark.top - GAP - box.height;
  top = Math.max(GAP, Math.min(top, height - box.height - GAP));
  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(top)}px`;
}

/** Whether the mark is drawn in the window, and inside `within`, the box of what scrolled. */
function inView(mark: DOMRect, within?: DOMRect): boolean {
  if (!mark.width && !mark.height) return false;
  const { width, height } = viewport();
  const top = Math.max(0, within?.top ?? 0);
  const bottom = Math.min(height, within?.bottom ?? height);
  const left = Math.max(0, within?.left ?? 0);
  const right = Math.min(width, within?.right ?? width);
  return mark.bottom > top && mark.top < bottom && mark.right > left && mark.left < right;
}

const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"]';

/** Whether the focus is in a dialog other than the card and the one the page is shown in. */
function focusElsewhere(card: HTMLElement, page: Element): boolean {
  const focus = document.activeElement;
  if (!focus || card.contains(focus)) return false;
  const dialog = focus.closest(DIALOG);
  return dialog !== null && !dialog.contains(page);
}

export function closeFootnotePopover(): void {
  open?.close();
}

/**
 * Keeps the open card when it shows the mark at `spot`, as a click on its mark
 * does, and tells whether it did.
 */
export function pinFootnotePopover(spot: MarkSpot | null): boolean {
  if (!open || !sameSpot(open.spot(), spot)) return false;
  open.pin();
  return true;
}

/** Places the open card at its mark again, after the text around the mark changed; closes it when the mark is gone. */
export function placeFootnotePopover(): void {
  open?.follow();
}

export function openFootnotePopover(): HTMLElement | null {
  return open?.node ?? null;
}

/** Forgets where the marks are that the pointer is on, rests on and was on at Escape: an edit moves them, in the pages it embeds too. */
export function forgetFootnoteSpots(): void {
  if (hovered) hovered = { ...hovered, node: null };
  if (dismissed) dismissed = { ...dismissed, node: null };
  if (pending) pending.mark = { ...pending.mark, node: null };
}

export function showFootnotePopover(options: FootnotePopoverOptions): HTMLElement {
  closeFootnotePopover();
  // The card that opens wins over a note the pointer was about to open.
  cancelHover();
  const node = document.createElement('div');
  node.className = 'folio-footnote-tip';
  node.setAttribute('role', 'dialog');
  node.setAttribute('aria-label', i18next.t('markdown:footnote.label'));
  const body = document.createElement('div');
  body.className = 'folio-footnote-tip__body';
  node.append(body);
  document.body.appendChild(node);
  options.fill(body);
  place(node, options.anchor() ?? new DOMRect());
  // A note drawn by React arrives after this call, and changes the size of the card.
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    const mark = options.anchor();
    if (mark) place(node, mark);
  });
  resize?.observe(node);
  const follow = (within?: DOMRect, settled = true) => {
    const mark = options.anchor();
    if (mark && !settled && !inView(mark)) return;
    if (!mark || !inView(mark, within)) return close();
    place(node, mark);
  };

  let hover = options.hover === true;
  let closing: ReturnType<typeof setTimeout> | null = null;
  const hold = () => {
    if (closing !== null) clearTimeout(closing);
    closing = null;
  };
  const release = () => {
    if (hover && closing === null) closing = setTimeout(close, HOVER_CLOSE_DELAY);
  };
  const onPointerOn = (event: PointerEvent) => {
    if (touch(event)) return;
    last = { clientX: event.clientX, clientY: event.clientY };
    hold();
  };
  const onPointerLeave = (event: PointerEvent) => {
    if (touch(event)) return;
    last = null;
    release();
  };

  /** A press on the mark keeps the card: the click that follows it keeps or replaces the card. */
  const onMark = (event: MouseEvent) => {
    const mark = options.markNode();
    const target = event.target as Node | null;
    if (mark && target && mark.contains(target)) return true;
    if (options.spotAt && sameSpot(options.spotAt(event), options.spot())) return true;
    const box = options.anchor();
    return !!box && box.width > 0 && box.height > 0
      && event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
  };
  const onPress = (event: MouseEvent) => {
    if (node.contains(event.target as Node) || onMark(event)) return leaveKeyboardAway();
    close();
    if (!finger || (event.target as Element | null)?.closest?.(TAPPABLE)) return;
    leaveKeyboardAway();
    swallowPress(event);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    // The card is the top layer: a dialog the page is shown in stays open.
    // A dialog opened later keeps its Escape, and the card closes with it.
    if (!focusElsewhere(node, options.page)) {
      event.preventDefault();
      event.stopPropagation();
    }
    const inside = node.contains(document.activeElement);
    cancelHover();
    close();
    // Without the card the pointer is on what the card lay over.
    if (!hovered) lookUnderPointer();
    dismissed = hovered ?? dismissed;
    if (inside) options.returnFocus?.focus();
  };
  const onScroll = (event: Event) => {
    // A long note scrolls inside the card.
    if (node.contains(event.target as Node)) return;
    const box = event.target instanceof Element ? event.target : null;
    // A box that does not hold the mark, a sidebar or a wide table, does not move it.
    const mark = options.markNode();
    if (box && mark && !box.contains(mark)) return;
    follow(box?.getBoundingClientRect());
  };
  const onResize = () => follow();
  const onClick = (event: MouseEvent) => {
    const target = event.target as Element | null;
    const copy = target?.closest<HTMLButtonElement>('[data-code-copy]');
    if (copy) {
      // A note drawn with <Markdown> has copied it already.
      if (!event.defaultPrevented) void copyCodeBlock(copy);
      return;
    }
    const anchor = target?.closest<HTMLAnchorElement>('a[href]');
    if (!anchor || event.button !== 0) return;
    if (options.onLink) {
      event.preventDefault();
      // The link is still in the card, and its place known; a card it opens replaces this one.
      options.onLink(anchor, event);
      close();
      return;
    }
    // After the note's own handler has followed the link.
    setTimeout(close);
  };
  const close = () => {
    if (open?.node !== node) return;
    open = null;
    hold();
    resize?.disconnect();
    document.removeEventListener('mousedown', onPress, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onResize);
    options.onClose?.(body);
    node.remove();
  };
  node.addEventListener('click', onClick);
  node.addEventListener('pointerenter', onPointerOn);
  node.addEventListener('pointermove', onPointerOn);
  node.addEventListener('pointerleave', onPointerLeave);
  document.addEventListener('mousedown', onPress, true);
  window.addEventListener('keydown', onKey, true);
  // Fixed coordinates go stale as soon as anything scrolls under them.
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onResize);
  const pin = () => {
    hover = false;
    hold();
  };
  open = { node, spot: options.spot, close, follow, hold, release, pin };
  if (options.returnFocus) {
    node.tabIndex = -1;
    node.focus({ preventScroll: true });
  }
  return node;
}

/** The moves a page has already looked at, so that the pages around it leave them alone. */
const decided = new WeakSet<Event>();

/**
 * Opens the note of a mark in `root` that the pointer rests on, as Wikipedia's
 * reference previews do, and closes it once the pointer has left the mark and
 * the card. A finger has no hover: a tap opens the note as a click does.
 */
export function hoverFootnotes(
  root: HTMLElement, markAt: (place: PointerPlace) => HoveredMark | null, page: FootnotePage = root,
): () => void {
  const watched: WatchedPage = { root, page, markAt };
  // A note drawn with <Markdown> watches its own marks: the card decides while the pointer is on it.
  const inCard = (node: Node | null) => !!open && !!node && open.node.contains(node);
  const onMove = (event: PointerEvent) => {
    // A page embedded in another has marks of its own: the innermost page under the pointer decides.
    if (touch(event) || decided.has(event)) return;
    decided.add(event);
    last = { clientX: event.clientX, clientY: event.clientY };
    if (inCard(event.target as Node | null)) {
      hovered = null;
      dismissed = null;
      return;
    }
    see(watched, event, event.type !== 'pointerover', event.buttons !== 0);
  };
  const onLeave = (event: PointerEvent) => {
    if (touch(event) || inCard(root)) return;
    last = null;
    hovered = null;
    dismissed = null;
    cancelHover();
    open?.release();
  };
  // The click that follows decides.
  const onDown = () => cancelHover();
  root.addEventListener('pointermove', onMove);
  root.addEventListener('pointerover', onMove);
  root.addEventListener('pointerleave', onLeave);
  root.addEventListener('pointerdown', onDown);
  if (!pages.size) {
    window.addEventListener('keydown', escapeHover, true);
    window.addEventListener('scroll', lookUnderPointer, true);
    window.addEventListener('pointerdown', notePress, true);
  }
  pages.set(root, watched);
  return () => {
    pages.delete(root);
    if (!pages.size) {
      window.removeEventListener('keydown', escapeHover, true);
      window.removeEventListener('scroll', lookUnderPointer, true);
      window.removeEventListener('pointerdown', notePress, true);
      // A page that is only drawn anew is back at once.
      queueMicrotask(() => {
        if (!pages.size) last = null;
      });
    }
    root.removeEventListener('pointermove', onMove);
    root.removeEventListener('pointerover', onMove);
    root.removeEventListener('pointerleave', onLeave);
    root.removeEventListener('pointerdown', onDown);
  };
}

/** The footnote a GFM footnote mark of Reading points to: its `href` is `#user-content-fn-…`. */
function footnoteOf(mark: HTMLAnchorElement, container: HTMLElement): HTMLLIElement | null {
  let id = mark.getAttribute('href')?.slice(1) ?? '';
  try {
    id = decodeURIComponent(id);
  } catch {
    // The address is used as it is written.
  }
  if (!id) return null;
  // The sanitizer prefixes the ids once more than the hrefs.
  const items = container.querySelectorAll<HTMLLIElement>('section[data-footnotes] li[id]');
  return Array.from(items).find((item) =>
    (item.id === id || item.id === `user-content-${id}`) && item.closest('.folio-markdown') === container) ?? null;
}

/** The content of a footnote of Reading without the links back to its marks. */
function footnoteContent(item: Element): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const child of Array.from(item.childNodes)) fragment.append(child.cloneNode(true));
  fragment.querySelectorAll('a[data-footnote-backref]').forEach((back) => back.remove());
  // The ids belong to the list.
  fragment.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  return fragment;
}

function sameClick(click: MouseEvent): MouseEvent {
  return new MouseEvent('click', {
    bubbles: true, cancelable: true, button: 0,
    ctrlKey: click.ctrlKey, metaKey: click.metaKey, shiftKey: click.shiftKey, altKey: click.altKey,
  });
}

/**
 * Opens the footnote of a mark Reading drew in `container` when the pointer
 * rests on the mark or the mark is clicked, instead of jumping to the list at
 * the end. A link of the card is clicked in the list instead, so that the page
 * follows it as it follows its own links. Called each time the page is drawn.
 */
export function attachFootnotePopovers(container: HTMLElement, page: FootnotePage = container): () => void {
  let shown: HTMLElement | null = null;
  // Live Reading draws a page anew into its old elements: the element of one mark can be that of another now.
  forgetFootnoteSpots();
  // A mark reached with the keyboard gives the focus to the card: the links of the note are next.
  const show = (item: HTMLLIElement, mark: HTMLAnchorElement, keyboard: boolean, hover = false, own = true) => {
    const links = Array.from(item.querySelectorAll<HTMLAnchorElement>('a[href]:not([data-footnote-backref])'));
    shown = showFootnotePopover({
      anchor: () => (mark.isConnected ? mark.getBoundingClientRect() : null),
      markNode: () => (mark.isConnected ? mark : null),
      spot: () => (own ? spotOf(mark) : null),
      hover,
      page: container,
      fill(body) {
        const note = document.createElement('div');
        note.className = 'folio-markdown';
        note.append(footnoteContent(item));
        body.append(note);
      },
      onLink(anchor, click) {
        // A note that points to another note shows that one here, not at the list.
        const next = anchor.matches('a[data-footnote-ref]') ? footnoteOf(anchor, container) : null;
        // A click on the mark shows the mark's own note again.
        if (next) return show(next, mark, keyboard || click.detail === 0, false, false);
        const index = Array.from(shown?.querySelectorAll('a[href]') ?? []).indexOf(anchor);
        links[index]?.dispatchEvent(sameClick(click));
      },
      returnFocus: keyboard ? mark : undefined,
    });
  };
  const spotOf = (mark: HTMLAnchorElement): MarkSpot => ({ node: mark, offset: 0, note: footnoteName(mark.getAttribute('href') ?? '') });
  const markOf = (event: Pick<Event, 'target'>): { mark: HTMLAnchorElement; item: HTMLLIElement } | null => {
    const mark = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[data-footnote-ref]');
    if (!mark || mark.closest('.folio-markdown') !== container) return null;
    const item = footnoteOf(mark, container);
    return item ? { mark, item } : null;
  };
  const onClick = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const found = markOf(event);
    if (!found) return;
    event.preventDefault();
    event.stopPropagation();
    const keyboard = event.detail === 0;
    if (!keyboard && pinFootnotePopover(spotOf(found.mark))) return;
    show(found.item, found.mark, keyboard);
  };
  container.addEventListener('click', onClick);
  const unhover = hoverFootnotes(container, (place) => {
    const found = markOf(place);
    return found && { spot: spotOf(found.mark), open: () => show(found.item, found.mark, false, true) };
  }, page);
  lookOnceDrawn();
  return () => {
    container.removeEventListener('click', onClick);
    unhover();
    // Its links point into the text that is drawn anew.
    if (shown && openFootnotePopover() === shown) closeFootnotePopover();
  };
}
