# Hand-off

The current state of Folio, for whoever picks the work up next — a person or
an agent. It describes what exists now. It is rewritten with every public
update rather than appended to, so there is no history to dig through.

Version: **0.4.10**.

Tables in the live editor and reading view expand to their full height by
default. Both views store explicit pins by page and table index under
`folio:tablePin:v2:`. The old key listed tables the reader had unpinned.
The editor reserves space for the last row and column controls outside
the grid so they do not make a table that fits scroll sideways.

The command toolbar starts hidden unless `folio.editor.toolbar` is `on`.
The editor and its toggle share the same preference. If a browser blocks
writes, the choice lasts until the page reloads. Text selection still
opens the floating formatting menu independently of this setting.

Record changes integrated into `main` in the [fork changelog](../CHANGELOG-CUSTOM.md), with the commit or pull request for each entry.

An installation can enable blog publishing for one space with `FOLIO_BLOG_SPACE`. A document that holds a ```base block and has no `date` lists other pages: it is public without a date and is not an article (`blog_listing` in `db/migrations/071_blog_listing_pages.sql`, the `listing` blog field from `listsPages` in `server/blogPublishing.ts`). `published: false` hides such a document, and so does front matter that indexing marks with an issue: front matter that cannot be read, a `published` that is not a boolean, an invalid `date` or an invalid `slug`. Such a document with a valid `date` is an article. `FOLIO_BLOG_INDEX_IDS` and the `index_ids` column of `blog_settings` are no longer read. Set `FOLIO_BLOG_UNDATED_IDS` only to the IDs of articles already public when the feature is enabled whose original publication date is unknown. Other articles require a `date` with a UTC offset or `Z`. An explicit `published: false` withdraws an article. A future date schedules publication. The first public transition and historical slugs are operational records in PostgreSQL. Keep them when restoring a site. An open blog page asks for its content again when the tab gets the focus: `confirmedData` (`web/src/app/public/confirmedData.ts`) keeps the page, the tree and the graph on screen until the server refuses them (401, 403, 404 or 410), and hides a cached answer until the first one after the mount. All addresses of a site share one site-info query, so the site view and its pinned theme stay mounted between posts. Before reverting to a release without the blog policy, close public access to the blog while it has unpublished articles.

The publication rules stay with a space after `FOLIO_BLOG_SPACE` is removed or names another space: its `blog_settings` row remains and its unpublished articles stay closed. This is deliberate. Dropping the rules would make every withdrawn, scheduled and undated article public.

When a page gives up an address it never published, the article that waits for that address gets it (`refresh_waiting_blog_posts` in `db/migrations/074_blog_recalculation.sql`). In a repository with a light footprint, a file that comes back after a delete keeps its page ID, historical slugs and first publication when its content is the same, or when its explicit `slug` names an address of a page that no longer exists (`formerBlogIdentity` in `server/storage.ts`). A live page or a page in the trash never loses its address this way. A space in the trash keeps these records in its snapshot. A page insert or move recalculates that page only. A page removal, or a move of a page with its own access rule, recalculates the space once per transaction.

The page properties API returns a document's front matter timestamp with the UTC offset the file has. `offsetDates` names the keys whose date needs one: `date` in the blog space. The properties panel keeps an existing offset, and gives a new `date` there the browser's offset for that day (`storedDate` in `web/src/app/properties/propertyValues.ts`).

Published articles have a stable `/posts/<slug>` address. Use `slug` to choose the address and `toc: false` to hide the automatic outline for one article. Public gateways that allow specific paths must forward GET and HEAD for `/posts/<slug>` to the public site, and GET for `/api/link-preview/image.png`, the generated picture that a page without a cover names as its `og:image`. Routes on the instance host use the site's existing `/public/<space>` prefix.

The fork includes upstream `main` through `0a0855f` (Folio 0.4.10). Commit features, fixes and documentation directly on `main`. For [upstream updates](../AGENTS.md#upstream-updates), keep the merge commit so the next update uses the last integrated upstream revision as its base. The migration runner tracks complete file names. Both projects have migrations numbered 065 through 070.

Open: saved offline copies expire when the server has not confirmed them within `FOLIO_SESSION_TTL_DAYS`. With `FOLIO_ACTIVITY_SESSION_PROVIDER` set, a Pocket ID browser session ends after 14 idle days or 30 days from the passkey sign-in, independent of that setting. A device that stays offline can therefore keep readable copies after its session has ended.

An absent `folio_wiki_properties` key enables the four document fields.
Reads derive the field list. Only the page switch writes the opt-out marker.
To mark a document verified, send the revision of the displayed body to
`PUT /api/pages/:id/verification` as `baseRevision`. A missing revision
returns 428 and a stale revision returns 409. See the [design and acceptance cases](design/2026-11-27-default-wiki-properties.md).

The sidebar and folder listing read the same decoded repository path from folder URLs. Use `folioLinkNavPath` to link to a directory so each filename is encoded exactly once.

Guest artifact URLs under `/art/guest/` recheck the current share or publication for each file. Proxies can route guest GET and HEAD requests there without forwarding credentials. Directly shared forms use `POST /api/share/:token/forms/:id/submit`. Published and nested forms remain read-only for guests.

The share header displays the Folio mark, page title and access mode. The product introduction card has been removed.

The document reader and offline PWA reader register `remark-cjk-friendly/parseOnly` alongside GFM. Both recognize emphasis boundaries next to CJK text. The outline, the notes panel and page titles (`parseMarkdownBody` in `headings.ts`, `shared/inlineText.ts`) use the same plugin, so a label reads as the page shows it. The server's page index (`server/markdownAst.ts`) does not: its heading labels keep such markers, its slugs are the same. The live editor uses a separate CodeMirror grammar.

Migration 067 records page grants for stored attachments and repository-file grants for guest-editable pages. It reconstructs legacy stored-asset grants from indexed references and preserves unlinked drafts for the recorded uploader. Earlier edit-share roots have no trustworthy record of approved references. Their owners can reattach the intended files. Public and share readers use page-scoped URLs. Attachment responses use `private, no-store`. Content cached under an older release follows its original expiry.

Open guest collaboration sockets recheck their share or publication for every batch of changes in either direction. Saving an unrelated change in an authenticated session leaves earlier guest-added attachment links unapproved. A deliberate signed paste of a stored attachment the editor can read, or an upload to the page, authorizes that attachment.

Every signed-in way of writing a page binds the stored attachments its author can read: the page API, MCP, table rows and cells, and an accepted proposal (`saveSubmittedBody` and `saveSubmittedCells` in `server/assetRoute.ts`). A proposal uses the rights of the person who proposed it, never the reviewer's, so an attachment only the reviewer can read stays closed.

When a scan removes a page whose file is gone, migration `073_retired_asset_grants.sql` keeps its attachment grants aside. They return when the same page ID comes back in the same space. The grants of a restricted page are not kept, because the page comes back without its restriction. A page deleted in Folio keeps its grants in its trash item only, and a purge removes them.

A trash restore holds the destination’s file permissions until the saved grants are installed. Restoring a pre-067 trash item begins with an empty repository-file grant list because its prior editor approvals are unknown. An interrupted restore can be retried after indexing when the saved paths still have the same page IDs. If that identity check fails or the process stopped between the file move and indexing, recover the database and files together from the pre-restore backup before retrying. The pending row preserves the original destination and blocks purging its trash item.

Migration `065_space_first_view.sql` stores the first view per space. Signed-in space entry opens the graph by default. Space admins can select Space home in Space settings. The sidebar home and `/s/<space>/home` open the root index or directory listing. Public sites keep their document landing page unless `.folio/site.json` sets `"landing": "graph"`: then the root opens the graph of the public pages (`PublicGraph`, a lazy chunk over `GET /api/public/spaces/:slug/graph`), the sidebar's first row reads "Graph" instead of "Space home", and the home page is an ordinary page whose canonical address is `/p/<id>` (the root's head, sitemap entry, llms index and chat card are the site's own: `publicRootPageId` in `server/publicSites.ts`). The graph route serves pages and tree edges only and ignores `tags`, `files` and `unresolved`: a ghost node would tell a missing link target apart from a closed one. `"sidebar": false` in the same file leaves out the left column and the phone menu button. `"theme"` pins the scheme: `theme.ts` `pinSiteTheme` wins over the reader's own `applyTheme` choice while the site is mounted, and the server writes the theme on the shell's `<html data-theme>` and theme-color (`pinShellTheme` in `server/pageMeta.ts`; not on `/share/` and `/invite/` of a site host, which are the app's) so the first paint uses it; `restoreTheme` pins it from the shell's `<meta name="folio-site-theme">`. `"nav"` lists header links by page path; `buildPublicSiteInfo` resolves them to the public pages (`publicNavLinks`), and the header shows them in place of the breadcrumbs.

The graph canvas (`web/src/app/graph/GraphCanvas.tsx`) is shared by the app's graph page, the local graph panel and a public site's graph. Highlights fade over 150 ms (`graphMotion.ts`), and the camera flies with `d3-interpolate`'s `interpolateZoom` for fit and the +/- buttons and keys; the wheel, a pinch and the arrow keys move it in one step. A set of nodes of which this canvas has placed none before (`isNewNodeSet` in `graphMotion.ts`) is laid out before it is drawn (warm-up ticks until alpha 0.05 or 150 ms), fitted even when the user had moved the camera, and faded in. Such a set is the first data, what a search leaves when this canvas has placed none of those nodes, or another space's graph on a canvas that is kept: going back or forward in the browser history between two spaces' graph pages keeps the canvas, while the space switcher replaces the app's whole layout and with it the canvas. The local graph panel and the full-size local graph are keyed by their page. In any other set, clearing a search that hid every node among them, a node this canvas has placed before starts from its last place (`lastPlaceRef`), a camera the user has moved stays where it is unless the host calls `refit` first (a click on a legend entry does), and the layout restarts at alpha 0.5, so the nodes move while it settles again. While the layout settles the camera follows the fitted view until the user moves it. With reduced motion every change on the canvas is one frame. On the full canvas fitting leaves room for the overlay at the top and the legend at the bottom: the host passes `fitInsets`, measured by `overlayInsets` in `GraphLegend.tsx`, and the room is given up when less than a third of the height would be left. Labels are planned in screen space by `graphLabels.ts`. The focus (the hovered node, or the selected node when none is hovered) and a local graph's centre always get a label, in the first spot (under the node) when no spot is clear, unless the tooltip shows that title. The neighbours of the focus are labelled next, at any zoom. On a graph of more than 40 nodes the overview labels the hubs among the nodes on screen (more than twice the links of the median node, at most 15); the other labels appear together when the zoom passes a threshold. Each of these labels tries eight spots around its node and takes the first that is on the canvas and clear of other labels and of nodes, or is left out. A hub label that is not a neighbour of the focus and finds no such spot takes, among the spots on the canvas and clear of other labels, the one that covers the fewest nodes; with none it is left out. A label cut at 39 characters (16 in the local graph panel) shows the full title in a tooltip when the mouse points at its node, under the node or above it near the bottom edge. Releasing a dragged node lets it go back into the layout. On a canvas taller than it is wide the x force is multiplied and the y force divided by the aspect ratio raised to the power 0.75. The legend (`GraphLegend`) is the same on the graph page and on a public site: pointing at an entry or reaching it with the keyboard brings its group forward, a click shows only that group and a second click everything. An entry with no query behind it (Space root, Other spaces, and with colours by kind the `tag`, `file` and `unresolved` kinds) is disabled and does neither. On a public site that filter lives in the component's state and is not saved. `buildGraphView` deals the folder and tag colours from this space's pages in the data it is given, before the search, so a group keeps its colour under a filter (kind colours are fixed per kind), and a root page that stands for a folder by its name (`folderPages` in `shared/folderTitles.ts`, the page tree's rule) takes that folder's colour and is found by `in:`.

Set `FOLIO_DISABLE_ASSISTANT=1` on deployments that provide AI access through external MCP clients and want to turn off the built-in chat. The server reports this setting in `AuthState.assistantDisabled`.

Migration `070_cjk_search.sql` indexes individual Japanese, Chinese and Korean characters. The search query matches adjacent characters in the index and checks the text for long pages and terms with punctuation. The fork also checks titles directly, gives title matches more weight and shows the text around a match. A single character still requires a whole word.

The `#fragment` of a page address names a heading by its anchor or its text. `findAnchor` in `web/src/markdown/index.tsx` (reading) and `scrollToDocumentFragment` in `web/src/editor/scroll-to-heading.ts` (editor) turn it into a slug with `slugifyHeading`; the reading view looks for an element with the exact id first. `rehypeFolioPageLinks` keeps the query and the fragment when it rewrites a page address; for a public site's own pages it keeps only the fragment.

Pictures above the heading load after the jump, so `holdScroll` (`web/src/markdown/holdScroll.ts`) repeats the jump whenever the text changes its size, until the reader moves. The browser does not always keep the place by itself. With the code before `holdScroll`, the section on a public site moved down by 1,200 px when the pictures above it loaded after the first jump, and a scroll of 1 px by script after that jump was enough for Chrome to keep the section in place. CodeMirror turns the browser's scroll anchoring off. As in Chrome's own jump to a fragment while a static page loads, the repeated jump also moves the section up when something below it grows and makes room. On a public site, a page too short to scroll the section to the top lets the section move down by what the page cannot scroll; the editor and the app's reading view keep it in place. A scroll without an input event in the five frames after the first jump or after a change in size counts as the jump's own (`OWN_SCROLL_FRAMES`). By the code, site CSS that sets `scroll-behavior: smooth` can make a jump take longer than that, and the hold then ends at the first jump; this was not measured.

In the editor, `measureOnContentResize` (`web/src/editor/content-resize.ts`) keeps the text in place after the reader has moved: it has CodeMirror measure and correct its position when the text changes its size. It also measures after every transaction. A transaction that redraws nothing notes "the bottom" when the editor is at its end but asks for no measure, and CodeMirror would use that note at the next change in height and scroll to the new bottom. By the code, a change in height in the same frame as such a transaction still scrolls to the bottom; this was not measured. CodeMirror's `scrollIntoView` also scrolls the boxes around the editor when the editor does not move by the whole distance: when the heading cannot reach the top, or is there already, a box around the editor that can scroll moves too. For this reason the outline panel is no taller than its row (`max-h-full` in `web/src/app/outline/OutlinePanel.tsx`): with `max-h-screen` it reached below the window by the header and any banner, so `main` could scroll by that much, and a jump scrolled it. On an edit share link the page around the editor scrolls. CodeMirror then corrects the position only when the editor has focus or within 100 ms of a wheel or touch event, so a picture that loads above a reader who has moved still shifts the text.

The switcher and MCP list every space the viewer can access. Primary and reference lists control their display order. Global document search retains its configured scope and topic priorities. Operators can supply exact wiki link routes for collections split across branches. See [Installation](INSTALL.md#primary-space-navigation).

OIDC token exchange selects the authentication method from the provider's discovery metadata and configured secret. SAML bearer confirmations use the configured ACS address, and SCIM responses honor requested attributes and sub-attributes. See [Installation](INSTALL.md#single-sign-on-openid-connect).

The fork serves both MCP lifecycles and enforces browser origins. See [MCP and REST](MCP.md#connecting) for the HTTP and OAuth settings. Regression tests cover mixed REST/MCP edits, history across renames, typed trash restores and viewer-specific link resolution. Table exports share their structured serializer across the browser and server.

Pushes to `main` and pull requests run type checks, the single sign-on screen tests, and the production build. Deployment automation can select the exact commit after CI succeeds.

## What Folio is

A team wiki whose content lives in Git. People write in the browser, together
and in real time; AI agents read and write the same pages through MCP; a space
can be published as a read-only website. One server process, PostgreSQL, Redis,
and a directory of Git repositories.

## How it is put together

| Part | What it does |
|---|---|
| `server/` | Fastify: REST API, authentication and access, Git synchronization, real-time collaboration, MCP, the assistant runtime, import and export |
| `web/` | React 19 interface: CodeMirror 6 editor, data tables, Excalidraw whiteboards, administration |
| `shared/` | Contracts between server and client (`contracts.ts`), the data-table codec, form codec |
| `db/migrations/` | Forward-only SQL migrations, applied at startup |

| Storage | Holds | Can it be rebuilt? |
|---|---|---|
| Git repositories (`data/repos/<space>/`) | All page content | It is the source |
| PostgreSQL | Accounts, access rights, sessions, tokens, the search index, page order for file pages, collaborative-editing snapshots (and with them whiteboard reactions), backups of live text the server replaced, trash records, notifications, the publishing settings of public sites, shared AI keys (encrypted), assistant conversations and analytics, the per-reader state of artifacts (`artifact_state`) | The index — yes, by scanning the files. The rest — no |
| Redis | The sign-in rate limit, locks, presence | Transient by design |
| Asset store (local disk or S3) | Uploaded images and attachments, addressed by content hash | No |

Some limits are only in the memory of the server process, not in Redis: the
limits on public-site downloads and on questions to Folio AI, the cache that
maps hosts to public sites, and the demo-mode limits on `/mcp` and the OAuth
endpoints. A restart resets them, and a second process would count on its own.

### Pages and files

| Kind | File | Notes |
|---|---|---|
| Document | `*.md` | Title is the first `#` heading. Front matter holds Folio's own keys (`id`, `order`, `status`, `icon`, `cover`); keys written by other tools are kept as they are. A space bound to a folder of a repository writes no `id` at all (see "Spaces inside a product repository") |
| Whiteboard | `*.excalidraw.svg` | An SVG with the editable scene embedded |
| Data table | `*.table.md` | Schema and views in front matter, rows as a GFM table |
| Form | `*.form.md` | Paired one to one with a data table |
| PDF | `*.pdf` | View only. Never written to by Folio |
| Office | `*.docx`, `*.xlsx`, `*.pptx` | View only, rendered in the browser |
| Artifact | `<name>.artifact/` (a folder) | Replaced as a whole, never edited in Folio. One page, however many files are inside |

Published pages and explicit share links render PDF and Office files in the read-only file viewers. Shared roots and children pass the share token to the repository file route, which enforces the current grant on every read.

A page with children takes one of two shapes: `X/index.md`, or `X.md` with a
folder `X/` next to it. Every operation that moves, renames, deletes or
restores a page has to handle both.

**Replacing a file page.** A PDF or Office page can be given a new file
(`server/filePages.ts`). The page id never changes, so everything keyed by it
(access rules, shares, stars, the URL) carries over; only the bytes and, if the
extension differs, the last part of the path change.

- `POST /api/pages/:id/file` takes one multipart `file`, runs the same name and
  magic-byte checks as the upload that creates a file page, needs the editor
  role and a write scope, and is not reachable through share links. Any of the
  four types may replace any other (pdf to pptx and back). It answers with the
  page plus `previousSha`.
- Every replace is **its own Git commit**, and before it the pending changes of
  the space are committed with `commitNow` (the author is whoever the space
  would have credited, not the person replacing). Without that flush the
  version being replaced could still be uncommitted and "restore" would have
  nothing to restore.
- A **changed extension is two commits**: first a pure rename, with the links
  in other documents rewritten into the same commit (the machinery of "Change
  slug", `rewriteLinksAfterMove`), then a commit with the new content. The
  rename stays a pure rename so `git log --follow` keeps one history across
  it. Only a change of case (`.PDF` to `.pdf`) is not a change.
- `previousSha` is the newest commit touching the file after that flush, i.e.
  the version just replaced. It is what the Undo toast restores. It is `null`
  when the new file was byte for byte identical (nothing was committed), and
  the interface then says nothing changed instead of offering Undo.
- The index row is updated directly (size, mtime, `updated_at`). A rescan
  would skip a file whose mtime and size look unchanged, and two same-sized
  versions written in one clock tick would go unnoticed. File pages have no
  extracted text, so there is nothing to reindex; search stays by title.
- `GET /api/pages/:id/history/:sha/file` serves the bytes at a commit (viewer
  role; `?download=1` for a download). It follows renames, so an older
  revision is found under the name it had then. The response is immutable and
  cached. `GET /api/pages/:id/history/:sha` for a file page returns only the
  path, extension and size at that revision, never the bytes. MCP has no way to
  read the bytes either.
- Restore of a file page goes through the same replace path (message
  `files: restore <path> to <sha7>`), so it is one more commit and also puts
  the old extension back.

### Artifacts

An artifact (`kind: "artifact"`) is an interactive page made by an agent: a
Claude artifact, a Cursor canvas, any self-contained HTML. Code: `server/artifact/`
(routes, serving, import, manifest, state, signed tokens) and `web/src/artifact/`
(view, import dialog, host bridge); migration 051 adds the kind and the
`artifact_state` table.

- **One folder is one page.** `<slug>.artifact/` holds `index.html`, an optional
  `artifact.yaml` (type, entry, source, capabilities; every other top-level key is
  a page property, read and written by the Properties panel straight in the
  manifest), the original source and `assets/`. The scan indexes the folder as a
  single page and never walks into it: nothing inside is a page or a space file,
  and a `.md` inside is not a page. The id is pinned to the path in the index.
  Rename, move, copy and trash are operations on the whole folder. A folder with an
  `index.html` and no manifest is still an artifact (no files are added to someone
  else's repository).
- **The frame is the security boundary.** The page is an iframe with `sandbox`
  and without `allow-same-origin`, so its origin is opaque: no cookies, no Folio
  API. `GET /art/<token>/<path>` is registered outside the session scope; the
  HMAC token (page, reader, 12 hours) is the whole credential and is minted into
  the page payload only for people who may read the page (session, share link,
  public site). Every response carries a `sandbox` Content-Security-Policy and
  the CDN allowlist; `connect-src` is `'self'` plus those CDNs, so an artifact
  cannot call other hosts. `ARTIFACTS_ORIGIN` (optional, not wired into the
  Compose files) moves the frames to a separate origin. Never add
  `allow-same-origin`, and never serve bundle files from a route that reads the
  session.
- **The host bridge** is inlined into the entry page: `window.storage` in the
  Claude artifact shape, a synchronous `localStorage` polyfill backed by memory
  (the browser forbids the real one in an opaque origin), and a `window.claude`
  stub that rejects. All traffic is `postMessage` to the parent, which checks
  `event.source`. The parent keeps the state: in the database for a signed-in
  reader (personal and shared), in the browser's `localStorage` for a guest
  (shared is read only).
- **Import** (`server/artifact/import.ts`): link, file or pasted HTML in the web
  app; `publish_artifact` over MCP. A link is downloaded only if it is a direct
  `https` file: http(s) only, private, loopback and link-local addresses refused
  after resolving, three redirects with the same check, 15 s, 20 MB. Share links
  of claude.ai, claude.site and Cursor are never fetched. ZIPs refuse `..`,
  absolute paths and symlinks and are capped at 500 files and 50 MB unpacked.
  Replacing keeps the id, properties, title and icon.
- Folio does not compile JSX or TSX. That is deliberate for now: agents build the
  page, Folio shows it.

### Page templates

- A template is any page under `_templates/` of a space (routes in
  `server/routes.ts`, placeholders in `server/templateVars.ts`, starters in
  `server/starterTemplates.ts`). There is no separate
  storage: creating from a template reuses the page copy machinery (the one
  behind duplicate and import), so subpages, properties, icon and asset links
  follow, and new page ids are minted for every copy.
- `POST /api/pages/from-template` takes `{templateId, space, parentPath, title?}`;
  `POST /api/pages/:id/make-template` takes `{title?, description?,
  includeChildren}` (`includeChildren` defaults to true) and is refused for the
  space root; `POST /api/spaces/:space/templates` takes `{title, description?}`
  and creates a blank document template. `GET /api/spaces/:space/templates`
  items carry `description`. The description is the template's property
  `template-description`: the picker shows it as a second line, the sidebar as a
  tooltip, and from-template drops it from the new page. In the web app both
  "Make template" and the Templates "+" (and the picker's empty-state button)
  open one dialog; it stays open and undismissable while the request runs. In documents `{{date}}`, `{{author}}` and
  `{{title}}` are substituted; unknown `{{…}}` are left alone.
- `_templates/` is excluded in one place per consumer: the page tree, graph,
  tags, bases, search of the tree and `publicReadablePageIds`. The sidebar
  "Templates" section is the only place that lists them.
- A new empty space gets three starter templates written from the server i18n
  bundles in the creator's language; a space cloned from Git gets none.

### Side-by-side comparison view

- `/compare?items=<id>,<id>@<sha>,…` (`web/src/app/compare/`): up to five
  columns, each a page as it is now (a live column) or one of its commits (a
  version column). The list a reader collects lives in the browser
  (`localStorage`), the address carries only page ids and commits: no titles, no
  text. Whoever opens a link fetches every column with their own rights, so a
  column they cannot open shows a notice and the rest still work; a link never
  grants access. `parseCompareParam` drops garbage and duplicates and cuts
  extras, so a hand-edited or stale link still opens.
- A live column is the ordinary page content, with the same editor and the same
  collaboration connection as the page route, not a second implementation. A
  version column is read-only (`VersionBody`): a document is rendered, a table or
  base shows its file text, a board or a file is a preview.
- "Highlight changes" diffs each version column against the leftmost column,
  block by block (`compareDiff.ts` over `settings/lineDiff.ts`); text that is new
  or changed is green, text that is gone is red and struck through, placed where
  it used to be. It is capped for very large pages and only marks version
  columns. "Compare side by side" is offered to viewers too, and not for a page that
  exists only on the device (offline).

### Real-time collaboration

Documents use the effective page role for both the body and its properties. An editor can type
in place when the document and the page role have arrived. A document created offline and open during its sync
keeps the space role until the first page role arrives, so its editor stays mounted. A viewer gets rendered Markdown. Each new document gets
its own editor session. Opening an ordinary document with a missing title leaves the file intact
until a local edit repairs the title.

The collaborative reader keeps a Markdown syntax tree for each text segment and reuses
the sanitized HTML of unchanged regions. It reconciles generated blocks against their
previous markup so edits preserve reader focus, text selections and mounted widgets.
Heading ids and table, note and to-do indices are assigned in document order. Ordinary
link definitions are scoped to their original segment. Glossary definitions and
cross-block HTML stay together so other parts of the page can refer to them.
Footnotes belong to the whole page (`markdown/footnotes.ts`): `readFootnotes` collects the
notes of all regions, parses each region that holds `[^` with their ids and numbers the
marks in document order. A region is drawn again only when its own text or numbers change.
The notes leave the region they are written in for one last region, the list. The ids of an
embedded page carry a prefix of that drawing (`embedFootnotePrefix`).
The outline worker parses one body snapshot for its headings, notes and to-dos. It takes
the most recent queued snapshot when a scan finishes. If workers are unavailable, the
same analysis runs on the main thread.

One Yjs document per open page, in a room named by the page id, over
`/collab`. Documents, data tables and whiteboards all use it. The server
loads the file into the document when the room opens, writes it back to the
file about 800 ms after a change, and stores a snapshot in PostgreSQL.

Viewers get a connection whose updates the server discards, and a page the
person may only view (page access) opens read-only instead of in an editor
whose typing would be dropped. A write made by an agent goes through the live
document when the room is open, so it appears in every open tab at once.

**Typed text must reach the server, and the browser must know it did.**

- *Editor to document.* `web/src/editor/collab-sync.ts` replaces
  y-codemirror's sync plugin. It never throws, compares the editor with the
  `Y.Text` after every change and repairs any difference, and hands the
  `Y.Text` whatever only the editor had when the view goes away. CodeMirror
  switches a plugin off for good when it throws once; an earlier plugin did
  exactly that and left text on screen that the document never saw.
- *Local copy.* The page's IndexedDB copy is reopened and rewritten in full
  when its connection breaks (another tab may delete it). It is deleted only
  after the server has acknowledged the edits: `web/src/app/collabAck.ts` reads
  the server's state vector from its sync replies and counts a doc as saved when
  that vector covers it, never on y-websocket's `synced` flag. Only this tab's
  own updates count, including what the doc already held when tracking began;
  pure deletes are invisible in state vectors, so a fresh sync step 1 after them
  confirms them. Unconfirmed edits turn the header badge into "Not saved" and
  `beforeunload` asks before the tab closes.
- *Server.* A failed write of the page file keeps the room's state in
  `ydoc_state`, is retried with backoff while the room is open, and the next
  open resumes the newer snapshot instead of the older file.
  `ydoc_state.file_body_sha256` records the hash of the body the room last
  wrote; a file that still hashes to it has not changed, so a differing
  snapshot is newer and wins (a NULL hash keeps the old rule: the file wins).
  Files are written atomically (temporary file, then rename); the temporary
  files are excluded from every `git add -A` and orphans are removed by a scan.
  A live room never holds `\r`: CRLF and CR become LF wherever text enters a
  `Y.Text`. Before the server replaces all of a live room's text (a file changed
  while closed, a REST or MCP body write, "Take the version from Git") the old
  text goes to `page_text_backups` (migration 035, no foreign key on purpose, so
  a backup outlives its page; pruned by age at boot and daily).

**Whiteboard reactions** (`web/src/diagrams/reactionsModel.ts`,
`BoardReactions.tsx`) live in a dedicated root of the board's `Y.Doc`,
`reactions: Y.Map`, one key per reaction: `<elementId>|<emoji>|<userId>`.
Adding is a `set`, removing a `delete`; because each triple owns its key, two
people reacting to one shape at once both survive the merge. The scene is never
touched, so a reaction is neither a scene edit nor an undo step. The map
travels over the same socket as the scene, is cached offline with the doc and
is persisted by the room snapshot, which encodes every root of the doc. It is
not written to the SVG file. The add button is not a hover affordance: it shows
only for exactly one selected reactable element (`reactionTarget` in
`reactionsModel.ts`; a bound label stands for its container), in Edit mode, with
the selection tool and no gesture in progress (drag, resize, rotate, text
editing, drawing), at the lower right corner of the selection frame, and the
palette closes when the selection goes. `BoardCanvas` passes
`canReact = canWrite && isEditingNow`: in View mode and for a read-only viewer
the chips are shown but inert, and there is no add or remove.

**Double-click into a shape** (`web/src/diagrams/boardDblclickText.ts`).
Excalidraw binds a double-click's text to an empty, unfilled shape only near
its centre or outline. A capture-phase `dblclick` listener on the board host
asks `containerForDblclickText` for the topmost empty rectangle, ellipse or
diamond under the point (arrows, lines and frames skipped) and opens that
shape's text through the same sole-selection + Enter path as a new sticky note
(`boardStickyEdit.ts`); anything else, and Alt, Ctrl or Cmd, goes to Excalidraw.

Other people's carets and selections are drawn by Folio's own plugin,
`web/src/editor/remote-selections.ts`, swapped in for the one that ships with
`y-codemirror.next` (same awareness `cursor` field and relative positions, so
old and new clients see each other). It emits one mark per selection, with the
colour in a CSS variable, and no line decorations. The presence fade in
`editor.css` dims the selection background and the caret after a peer has been
idle for a few seconds; it must only ever touch those. Building the
decorations never throws: positions are mapped from the `\r\n` text of the
`Y.Text`, clamped and sorted, a failure keeps the previous set, and a caret that
would fall inside an atomic range (a replaced list marker, a widget) is moved
to its edge. It is presentation only and writes nothing to the document.

The sidebar tree has its own signal. Database triggers on the page tables
publish through PostgreSQL `LISTEN`/`NOTIFY`; the server listens on a
dedicated connection and sends `{type:'tree', space, v}` over the per-user
`/events` socket, only to sessions that can read that space. The client
answers by invalidating its tree query, with a little jitter. Signals are
coalesced, so a burst of changes costs a few refreshes, but the last change
of a burst always shows within a second or two.

### Desktop block editing

`web/src/editor/page-blocks.ts` groups Markdown lines using the syntax tree
and the same widget ranges as live preview. A body text line is a block.
Each nested list has its own sibling group so an intervening parent
paragraph stays outside child operations. The page title and unfinished
top-level fences are outside the block menu. Plain paragraphs use one
em space (U+2003) per level to avoid Markdown's indented code syntax.
Other Markdown readers may show the spacing without the hierarchy.
Paragraph lines separated by a parsed Markdown hard break stay together
when selected or moved. Shift+Enter inserts two spaces and a newline.

Live preview folds plain quote prefixes, emphasizes the page title and
strikes through checked items. Source mode keeps quote markers visible.
The gutter aligns with the first row of text. Empty body lines show an
insert button. Top-level blocks show it next to the handle when there
are 22 pixels of free space. The picker uses the same block commands
as slash completion. Its query stays out of the document. A child page
gets a separate line only after creation succeeds.

`block-editing.ts` shares operations between shortcuts and the handle.
`block-selection.ts` distinguishes a block selection from a text range so
the preview keeps covered widgets folded and the floating text bar stays
out of the way. Document changes cancel an active drag. A remote edit maps
the block selection and the target of an open block or insert menu, and the
menu closes only when that edit touches its target. A structural edit
uses one CodeMirror transaction with its own Yjs undo boundary. The same
transaction renumbers the ordered lists that gained or lost items
(`renumberLists`), because live preview shows the numbers as written. Keyboard
moves stay between siblings. A drag can match another paragraph or list
item's indentation. A vertical guide joins two plain paragraphs in a
columns table after checking the GFM round trip. Conversion is limited to simple, non-nested blocks.
The block commands depend on a complete parse. Very large documents can
need time to finish parsing before a handle appears.

The live editor uses Space after `[]`, `>` and `"` for tasks, toggles and
quotes. They add a blank line when Markdown would read the next line as
part of the new block. Pasting Markdown bypasses these shortcuts. Cmd/Ctrl+K on selected
text wins over the shell switcher. The live `@` picker reuses the page
and people indexes. Relative dates are resolved to local calendar dates.
`subpage.ts` maps a pending slash command through other edits. If the
command disappears after creation starts, the child may exist without a link.

Synced paragraphs reuse the Obsidian block ID and embed syntax. A reference
looks like `![[notes/example.md#^sync-1234]]`. Keep the paragraph on one
line between blank lines. Renaming or duplicating the marker can stop
editing. The live editor resolves exact paths in the current space and uses
the source page's Yjs session. Remote editing checks the effective role
before connecting and again on save. Other embeds retain the reading
renderer. A direct synced paragraph may refer to the same page: Reading then
takes its text from the Markdown it shows (`syncedParagraph.ts`), because the
server cuts it out of the saved page. Nested
references keep the cycle guard. Drafts check for intervening edits before
writing. Concurrent disconnected updates still follow the normal Yjs rules.

### Inline syntax and the editor

The editor has three parsers for the same text, and an inline construct has to
exist in each: the Lezer grammar of the editor (`web/src/editor/*-syntax.ts`),
the remark/micromark pipeline of Reading (`web/src/markdown/pipeline.ts`), and
the server's export and import code (`server/export/`, `server/confluenceImport.ts`).
Plain TypeScript with no DOM lives in `shared/` so both sides import it.

- **Title repair waits for a local edit.** Opening or refetching a page and
  receiving another person's edits leave the document unchanged. The first
  local edit repairs a missing heading with one insertion. A heading marker
  that this edit writes is the start of a new title and stays empty.
  A title that auto-renames the file
  changes the page path, so the editor's services facet is reconfigured in a
  compartment; the CodeMirror view, caret and focus are not rebuilt. Replacing
  the whole document on a page that held only its title (`# Title`) is a title
  edit: the marker comes back and the typed line becomes the title, not a
  paragraph under the old one (`protected-title.ts`, `isTitleOnlyDocument`).
  Typing in front of the marker only shifts it right; the guard moves that same
  marker back to the start and deletes the shifted one, so the typed text joins
  the title instead of the line gaining a second `#`. Erasing the blank after
  `#` restores the blank (`protectPageTitle`'s repair). A key typed over a
  selection of the whole page is applied from `beforeinput` rather than by the
  browser (Chrome left an empty line behind: `# New page\n\nH\nello`), and a
  composition (IME) over the whole page, or in front of the marker, first has
  its selection moved by a `compositionstart` observer, because the guard
  rewriting text around a running composition doubled its first character.
  The properties block sits on the next line, before it, never on the H1's
  line break: there CodeMirror read a keystroke in the title back without the
  break, the H1 guard took it for a replacement of the rest of the page and
  dropped it, and the title could not be typed into (`title-slot.ts`).
- **Backspace and Delete next to a table or a rule** never glue text onto the
  table's last row or put it above a `---`; Clear formatting turns a whole
  heading or quote into a paragraph and unlinks links; marker runs of four or
  more asterisks are repaired by Bold, Italic and Clear formatting. Pasted
  ChatGPT HTML is converted to tight lists, fenced code, one bold pair and
  minimal escapes; a block paste on an empty line keeps one blank line on each
  side.
- **Status tag**, `:status[Done]{color=green}`: a remark text directive.
  `shared/status.ts` holds the palette (grey, blue, green, yellow, red,
  purple; anything else is grey), the label escaping and the parser of the
  attributes. Reading renders `span.folio-status.folio-status--<colour>`; Live
  edit shows an atomic badge widget with a popover (`status-widget.ts`). The
  label is stored as typed; capitals come from CSS, so search, export and copy
  keep the original characters. Search indexes the label and strips the syntax
  (`stripStatusDirectives`), so the colour is never a search hit. PDF and DOCX
  take the colours from `STATUS_PALETTE`, which is kept equal to
  `web/src/markdown/status.css` by hand. A Confluence status macro (rendered
  lozenge or storage-format macro) becomes the tag; inside a table that has to
  stay raw HTML, the styled span is kept, and Reading renders it identically.
- **Underline**, `++text++`: a delimiter pair resolved like `~~`. The Lezer
  rule is `web/src/editor/underline-syntax.ts`, the Reading/export rule is a
  micromark extension in `shared/underline.ts`; the two copies must stay in
  step. Exactly two plus signs, with the same left/right flanking rules as GFM
  strike-through, so `C++`, `a + b` and `+++` stay text. It renders as `<ins>`.
  `<ins>` and `<u>` written as raw HTML on old pages are still read and shown
  underlined. `underline-migrate.ts` is a pure function that rewrites such
  pairs as `++` (un-crossing `<ins>**x</ins>**` into `**++x++**`), converting
  a pair only if the result really parses and counting the ones it left;
  nothing in the application calls it, and nothing runs it by itself.
- **Copy and cut** in Live edit (`copy-markdown.ts`, `copy-html.ts`): the
  selection is mapped back to source through the syntax tree. Every inline
  construct the selection cuts into contributes whatever part of its opening
  and closing marker the selection does not already contain; block prefixes
  (`## `, `- `, `> `) come along only when the selection covers the start of a
  line. The clipboard gets `text/plain` (that Markdown) and `text/html` (the
  rendered result). Adding an inline form to the grammar means adding a line
  to the table of layers in `copy-markdown.ts` and a test. Pasting HTML from
  Folio or from Reading goes through `html-paste.ts`, which turns highlight,
  status tags and strike-through back into their Markdown.
- **Lists** in Live edit are drawn like Reading: a bullet widget replaces the
  marker (disc, circle, square by depth), nested items indent per level with a
  hanging indent, numbers stay real text, task items show the checkbox. In
  Reading, markers hang in a gutter outside the item.
- **Table cells** have a flat inline tokenizer of their own
  (`gfm-table.ts`); it now builds a nested tree, so a cell draws bold inside
  underline, highlight inside bold and a status tag, and reading a rich cell
  back keeps underline and highlight.
  In Reading and Live edit, each ordered list in a cell starts at its first
  written number. Saving a cell edit keeps that start and numbers subsequent
  items consecutively at the same nesting depth.
  `updateCellLinks` (`table/cm/cell-links.ts`) puts anchors around the links of
  closed cells. `lineLinks` (`document-links.ts`) finds them with the parser and the link rules of the
  text, not with the cell tokenizer (a `#tag` and a footnote mark are left
  out), and the text the grid drew stays as it is, so a click beside a link
  maps to the source as before. An edit share link shows the line as the
  pipeline renders it instead (`updateSharedCellLinks`), only the labels of its
  links. `sharedToRawOffset` finds the place of a click there by rendering: it puts
  a mark at the likely places of the source and takes the one whose mark is drawn
  where the click was; a mark drawn elsewhere narrows the search. It takes the most
  similar place where a mark changes the markup, as in the name of a reference, and
  when eight rounds find none (a hundred links whose addresses repeat the clicked
  text). Counting the markup by hand instead went wrong for one kind of it after
  another.
  The press on a link has to stay prevented: left to the browser it blurs the open
  cell, the commit rebuilds the grid, and the link is gone before its click.
- **Footnotes** (`editor/footnotes.ts`, `markdown/footnotePopover.ts`): the
  editor reads the notes of the document with a line scanner that follows GFM
  (indented and lazy lines, notes in a quote or a list item, the first of two notes with
  one label wins) and the syntax tree says which marks are text (code, comments, addresses);
  past the end of a tree that is still being built the lines alone decide. It marks `[^label]` only where a note exists, outside code. `footnotesOf`
  numbers the notes by their first reference, first in the text and then in
  the notes, as GFM does. Live preview replaces a mark and the label of a note
  with the number (atomic, so the caret steps over it and Backspace removes
  it); a mark with the caret strictly inside shows as written, and the source
  view only tints it. `footnote-syntax.ts` teaches Lezer the definition
  (`FootnoteDefinition`), so that an indented second paragraph of a note is a
  paragraph and not code. A note that is one address still parses as a
  link definition outside it, so `indirectLink` (`reference-links.ts`) ignores
  names that start with `^`. In a closed table cell the mark is wrapped in an
  element that keeps the written text and draws the number with CSS, because
  the grid reads the text of its cells back; a press on it is stopped before
  the cell opens, and an open cell is left alone. `hoverFootnotes` opens a card after the pointer
  (not a finger) rests 300 ms on a mark, and that card closes 300 ms after the
  pointer has left the mark and the card. Wikipedia's Popups code gives
  reference previews the same 300 ms (`FETCH_START_DELAY` 150 ms and the 150
  ms that Cite registers); its page previews wait 500 ms. `spot` tells one
  mark from another (in the text of the editor its position; in a closed table
  cell the text node of the cell and the offset in it; in Reading its element)
  and names the note it points to, so a click on the mark of an open card
  keeps it (`pinFootnotePopover`) instead of drawing it anew, and `spotAt`
  finds the mark under a press even when something drawn inside it splits it:
  a press on the mark does not close its card, and a press that moves the
  pointer opens nothing. A finger must not bring up the on-screen keyboard: a
  tap on a mark keeps its `mousedown` from the editor (`pressedByFinger`), a
  tap outside the card only closes it (`swallowPress`; controls and other marks
  still get theirs), and text that kept the focus after the reader put the
  keyboard away loses it (`leaveKeyboardAway`). The waiting mark, the mark under the pointer and the
  mark that Escape dismissed are kept once for all pages, because an embedded
  page, in Reading or in the editor, is a `<Markdown>` with marks of its own
  inside another page: the innermost page under the pointer decides a move
  (`decided`). In the editor the note of a card is a `<Markdown>` too, but the
  card is in `<body>`, and moves over it are left to the card (`inCard`).
  Escape cancels the wait and dismisses the mark under the pointer, also when
  no card is open, and the mark under the card when the pointer is on the
  card. An edit moves marks and draws them anew, in live Reading into the old
  elements, so the place of the dismissed mark is forgotten after it
  (`forgetFootnoteSpots`); until the pointer has left, any mark of the same
  note in the same page then counts as the dismissed one, and a mark of
  another note opens. The page is told by its path in Reading, because an edit
  can mount an embedded page again. A scroll or an edit under a still pointer
  sends `pointerover` and no move, and neither while the pointer stays on the
  text of one closed cell, so a scroll and an edit also look again at what is
  under the pointer (`lookUnderPointer`): the editor once its measure is over,
  because it ends with a scroll that keeps the text in its place, and Reading
  once every page of the drawing is in (`lookOnceDrawn`), because React draws
  an embedded page before the page around it. One function takes in all of it
  (`see`): a page that moved under the pointer can end a wait but begins none.
  A wait goes on when its mark is drawn anew under the pointer, as when the
  names of the linked pages arrive just after the page opened. An embedded
  page that is mounted again is away for a moment, and what lies below it
  moves up and back, so a wait on a mark of that page goes on and opens the
  note if the page is back in time, and after an edit the dismissed mark stays
  dismissed until the pointer has been seen on it again and then off it, or
  has moved beside it. What moves a closed cell without a scroll or an edit,
  such as an image that loads above it, is seen at the next move or scroll. A
  page that goes away altogether is not told from that: when it comes back,
  the mark that was dismissed opens nothing until the pointer has moved over
  the page beside the mark, and neither does the mark the pointer was on
  before an Escape pressed meanwhile, unless another page was drawn in
  between. A card the keyboard is in stays when the pointer rests on another
  mark, and a nested note in Reading has no `spot`, so a click on the mark
  shows the mark's own note again. The card is one fixed node in `<body>` that
  reads where its mark is (`anchor`) whenever something scrolls or the window
  changes size, and closes when the mark leaves the view or the box that
  scrolled. In the editor `mountMarkdown` draws the note; the reader's own
  edit closes the card, an edit of someone else moves it with the mark
  (`followEdit`) and closes it when the mark or its note is gone, when the
  mark names another note, when it takes the mark from under the pointer that
  opened the card, and in a closed table cell when the edit is in the same
  table, whose grid is drawn anew; the card keeps the text the note had when
  it opened. The card of an embedded page moves with its mark when the page
  around it changes; when that takes the mark out of view in Reading, a
  clicked card stays where it is until the next scroll or change of the window
  size, and one the pointer opened closes as when the pointer leaves. In
  Reading the card holds a copy of the note from the list, a click on a link
  in it is passed to the same link in the list, and a click on a mark in it
  shows that note in the same card. The card takes Escape before the dialog
  the page is shown in, unless the focus is in another dialog (`page` names
  the page of the mark); a menu or a popover that is not a dialog loses that
  Escape. A scroll of a box that does not hold the mark (`markNode`), such as
  a sidebar or a wide table, is ignored. The scan of the notes runs once for
  each version of the document.
- **Links in widgets** (table cells, the previews of HTML blocks, details and
  MDX components, `::pagetree`) open through `followWidgetLinks`
  (`document-links.ts`), by the rules of the links in the text. The three
  previews are drawn by `ctx.mountMarkdown`, in portals of the app's own React
  tree, so they know the page's wikilinks and its router; details and components
  get the document's reference definitions around their source, in the order of the
  document, because the first definition of a name counts. Their hosts have
  `pointer-events: none`, so that a click lands on the block and opens its
  source; `editor.css` turns it back on for `a[href]`. jsdom does not apply
  that rule: check a change here with real clicks.
- **Link cards and ⌘/Ctrl-click** in the editor come from upstream, the plain click
  that opens a link from the fork. The press of a modified click opens the new tab
  (`link-open.ts`), so `openedByPress` (`document-links.ts`) cancels the click that
  follows it; without that the browser opens a second tab. `data-target` on the
  anchor of a cell is what the card reads. A card takes the space of the page from
  the link index, because a link can lead to another space, and an edit share link
  has no page cards.
  A modified press (`link-open.ts`) opens a link the editor draws
  (`cm-folio-document-link`), a link of a widget that calls `followWidgetLinks` and
  is not a `.folio-markdown` preview (tables, the page tree), and a link whose source
  is shown (`linkTargetAt`). The links of a details, HTML or MDX preview are opened by
  the `<Markdown>` that draws them; the links of a base view are left to the browser.
  Because a plain click opens a link, a double-click on a link does not select its
  address or label as upstream's `dblclick-select.ts` does: nothing is selected,
  and a web address opens in a new tab on each click.
  A press on a link drawn in a toggle's title opens the link and leaves the toggle
  as it is: `callout-select.ts` leaves drawn links alone.
- **Code blocks**: one list of token groups, `web/src/markdown/codeSyntax.ts`,
  colours fenced code in Live edit (`folioHighlight`) and in Reading
  (`codeBlocks.ts`). Reading colours the DOM after it is drawn, with the
  parsers and the fence-name rule (`codeLanguage`) that Live edit uses: a name
  that contains a known one counts, except for LaTeX, because `text` contains
  `tex`. `markdown-setup.ts` repeats the rule, and a test compares the two. The
  pipeline's HTML stays plain. The colour values are
  written twice and kept equal by hand: `--md-syn-*` in `markdown.css` against
  `--folio-ed-syn-*`, `--folio-ed-muted` (punctuation) and `--folio-ed-danger`
  (invalid) in `editor.css`. Only those nine groups match. `folioHighlight`
  also styles the tags it uses for Markdown itself (escape, atom, labelName,
  processingInstruction, link, url, heading, emphasis and others), and a
  language parser can give a token one of them (a CSS keyframe name, a YAML
  anchor, an XML processing instruction): Live edit styles such a token,
  Reading leaves it plain. A block that names a language or gets a copy
  button sits in a `.folio-code-block` wrapper. The language header
  (`.folio-code-header`) and the copy button come before the `<pre>` and are
  absolutely positioned over it; both carry `data-reading-chrome`. The header
  shows the fence's word as written from its `data-language` (also on the
  wrapper) through CSS `content: attr()`, so it has no text node: a comment's
  painted range is one DOM range that would colour any text inside it, and a
  range from the paragraph above into the code would otherwise take the name
  in. The copy button copies the `<pre>`'s text only. Inside the wrapper
  the `<code>` scrolls instead of the `<pre>`; a block with a header adds
  the header's 3em to the `<pre>`'s top padding, and a block with a button but no
  header keeps a column on the right free for the button. `<Markdown
  codeCopy={false}>` leaves the button out but keeps the header; Live edit's
  previews of details, HTML and MDX blocks use it, because a click on a code
  block there opens the source.

### Git synchronization

Edits reach the file immediately. The commit is made after about 90 seconds of
quiet in the space, with the last editor as its author. Spaces with a remote
fetch every three minutes and before each push; divergence is merged, and a
conflict leaves the markers in the text and marks the space until they are
gone. "Take the version from Git" resets a space to the remote branch after
saving the current state into a backup branch.

Git credentials (`server/git.ts` `remoteAuthEnv`, `server/gitCredentials.ts`):
authenticated operations (clone, fetch, push, the push-token check, probes with
a token) run with `credential.helper` reset and `http.followRedirects=false`,
both set through `GIT_CONFIG_COUNT/KEY_n/VALUE_n` entries appended after any the
environment already has. The generated askpass helper answers only for the host
of the repository: `FOLIO_ASKPASS_HOST` when the URL is known up front (clone,
probes), otherwise the host of the clone's `remote.origin.url`; a prompt naming
another host gets an empty answer. So a remote that answers 302 to another host
never receives the token, and a repository that moved on the same host fails
with git's redirect error until its URL is updated. Repository URLs never carry
credentials in what Folio shows: `redactUrlUserinfo` (`shared/redactUrl.ts`)
strips the userinfo of http(s) URLs from `SpaceInfo.git.repoUrl` and from
`GitError` messages (so also from `last_error` and logs). A NEW URL with a
username or password is refused with 400 in create-from-repo, `connect-git`
and the branch/tree probes (the token goes in the token field). A stored
`repo_url` that already has userinfo is left as it is and keeps syncing, since
git reads the URL from the stored value and the clone's `origin`.

### Spaces inside a product repository

In the signed-in reading view, an unresolved `[[folder/note|alias]]` may name an
exact path in this repository and branch, including another space rooted at
that folder. Page metadata resolves it only when one visible note matches,
using the usual page ACL. Links keep their original Markdown; aliases and
heading anchors stay intact. Public views, embeds, graphs and backlink indexes
continue to use their space-local wikilink resolution.

A space can be bound to a folder of a repository (a root path such as
`docs/`), so documentation lives next to the code and other tools keep reading
the same files.

- **Foreign front matter survives.** `server/frontmatter.ts` merges only
  Folio's keys (`id`, `order`, `status`, `icon`, `cover`) into an existing
  block, line by line. Keys from Docusaurus, MkDocs, Hugo or Jekyll, comments,
  lists, quoting and line endings stay byte for byte. After the merge the block
  is parsed again and only Folio's keys may differ; if anything else moved,
  the block is rewritten from the parsed data without losing a key. A block
  that cannot be parsed is not touched.
- **Light footprint.** A space with a root path (`isLightFootprintSpace`)
  never gets an `id` written into its files, neither on a scan nor on create
  or save. The id lives in the index, found again through the mechanism that
  file pages already use (a claim, the same path, an orphan of the same size,
  else a deterministic id from the path), and move, rename, copy, duplicate and
  restore from the trash all pass their claims on. The space's `.folio` file is
  a dotfile inside the folder, `<rootPath>/.<slug>.folio`. A space that already
  has ids in its files or a `<slug>.folio` in the repository root keeps
  working as it did, without a migration. A space without a root path writes
  its `id` as before.
- **Images in the repository.** A per-space setting (space menu, "Image
  storage"; `PUT /api/spaces/:space/asset-mode`, audited as `space.asset_mode`)
  sends new pasted images to `assets/` under the content root and links them
  with a relative path (`assetLinkTarget` in `uploads.ts`), so GitHub shows
  them.
- **Moving a page keeps links working.** `collab.movePage` (and its undo)
  recalculates the relative links of the moved pages and rewrites the links to
  them from other pages, all in one commit (`docs: move <old> -> <new>`).
  Only `[text](path)` links and images are rewritten. A scan indexes links
  after the whole walk, so a link to a page that sorts later is not stored as
  broken.

### Git providers

- **Connect with GitHub** (`server/auth/githubConnect.ts`). A signed-in person
  links a github.com account in "Git access" through a GitHub OAuth App instead
  of pasting a token. It is not a sign-in method: `GET
  /api/auth/github-connect/start|callback` need the cookie session. State,
  PKCE (S256), the user id and the return path travel in a cookie sealed with
  `FOLIO_SECRET` (AES-GCM); the scope is `repo`; the token is saved as the
  person's git credential for github.com (migration 036 adds `source`, `pat` or
  `oauth`, and `account_login`), replacing a token saved earlier. `GET
  /api/config` reports `githubOAuth` only when both keys and `FOLIO_SECRET`
  are set and demo mode is off. GitHub Enterprise still uses tokens.
- **Repository lists** in the "create space" dialog follow the provider's
  pagination (never leaving the original host), failures come back typed
  (invalid token, rate limit, SAML single sign-on, forbidden, unreachable), and
  a space created without a branch asks the remote for its real default branch.
- The request log drops the query string of the Google and GitHub callbacks
  (a one-time code) and the guest token of a public-site conversation
  (`server/logRedaction.ts`).

### Offline

The manifest requests `navigate-existing` for captured links. The server
adds the absolute app identity for installed-app detection
(`getInstalledRelatedApps`, Chromium only). `installed/openApp.ts` hands a
document to the app by following its `web+folio:` link, which the manifest
registers as a protocol handler. The app opens `/open-link`, goes on to the
document and confirms on the `folio-app` BroadcastChannel. The tab never opens
or closes a window: the version before this one called `window.open` and
`window.close`, and readers lost their tab. With no
confirmation and no loss of focus after four seconds the tab reports a failure.
"Always open in the app" is a setting of the browser profile (`localStorage`)
and acts only on a document that starts a tab from outside Folio
(`startsOnLink`, by the referrer: a link of Folio's own that opens a tab takes its
`rel` from `newTabRel`). Chromium accepts one external launch without a click and
blocks the next one until the reader's next input in the browser, so a blocked
automatic launch offers a button.

To check this flow, use a disposable profile in a headed Chrome and answer both
prompts, the one for the link and the one for the app. The letters after
`web+` must be `a` to `z`: Chrome drops a handler such as `web+folio2`
without a message. Use a scheme of your own (`web+foliotest`) in a test build,
or macOS can hand the link to an app that is already installed.

An open offline reader schedules expiry at the next saved copy deadline.
Losing edit access locks unsaved input for copying while read access lasts.
The locked text is kept in the open reader only. Loss of read access,
account change and expiry clear it.

InstallItem holds the browser install event until a click. The sign-in screen and wiki routes
show an install notice even without a sidebar. Dismissal hides the notice
for seven days. The menu can still use a pending event. Check both a fresh
browser profile and standalone mode when changing install behavior.

The app shell and cold-start reader use the same saved theme and title bar colors. In system mode the browser selects a theme color with its media query.

A page created offline gets its final id on the client and keeps its Yjs
document in IndexedDB. On reconnect the client sends the id and the document
state; the server writes the file from that state, so the open editor simply
reconnects to the same document. Repeating the request is safe.

The production service worker installs on the first wiki visit. It caches
the reader and separately tries the hashed app entry assets. Only failed
home, space and document navigations with recognized parameters fall back
to the reader. Private responses stay outside Cache Storage.

Explicit saves put Markdown and limited same-origin attachments in an
account-scoped IndexedDB store. The reader accepts drafts only for writable
copies. On reconnect, readerSync checks the role and submits the original
body revision and account header. If the saved base still matches the server
after normalizing line endings and a final newline, the client can retry once
with the new revision. An accepted upload becomes the saved base at once, so
a draft written during the upload uses the same retry. The reader refuses a
save only if the text it opened with has changed. A competing change or loss
of write access keeps the draft for copying while read access lasts. Logout, account changes,
revocation, expiry and disabling the PWA can remove these drafts. The Yjs
queue remains separate. Background and periodic sync are optional. The
next access check for a readable saved page retries missing periodic
registration, including after a user installs the app.

The worker uses the worker export condition for Markdown parsing. Test its
built bundle without a DOM. Incomplete page responses leave saved data alone.
A temporary attachment outage can keep the last copy of a linked file.
An access denial drops that file. Only a 403 or 404 that carries the account
header is a denial. A proxy can answer the same codes during a redeploy, and
those leave copies, drafts and files alone. A stored `/a/<sha>/` file gets
only a HEAD request to check access. A confirmed role restarts the expiry
clock even if the draft or the body then fails to sync.

Migration 072 stores encrypted push credentials and session subscriptions.
Web Push needs an HTTPS PUBLIC_URL and FOLIO_SECRET. Notifications carry
the unread count. A click focuses an open window and never navigates it. A
subscription made for a replaced server key counts as off. OS sharing uses
POST to the worker, which passes the preview in a fragment. Without a worker
the server redirects the POST to `/capture` and drops the text unread.
Signing in again may require sharing again. File launches and shared text require an explicit choice of destination and
confirmation. The dialog and the server read the title with the same
`shared/pageTitle.ts`. Test real installation, device integrations and
delivery on the target platforms before relying on them.

### Access

Roles per space (admin, editor, viewer) given to a person or to a **group**;
space visibility (`private`, `instance` for reading by every active user, or
`public` for reading by anyone, see "Public sites"); page-level access that can
only narrow what the space allows and is inherited by child pages (the lowest
role on the chain of restrictions wins). The instance administrator manages
people and access but has no automatic access to private spaces.
An invitation opened by someone who is already signed in can be accepted with
that account; signing out is a separate secondary action.

Every path that returns content filters by these rules: the tree, search,
quick switcher, subtree, backlinks, collaboration, MCP, export. The public
site applies its own, narrower policy (see below).

**Public-demo mode** (`server/demo.ts`, `FOLIO_DEMO_MODE=1`) is inert unless
switched on (the project's own demo runs it at <https://demo.foliowiki.online>,
shared login, data reset every 24 hours): `GET /api/auth/state` then carries the demo accounts (to
signed-out visitors only) and the reset interval, the sign-in screen shows
account cards and the app a banner. For everyone in that mode, tokens, the
assistant and AI keys, endpoints that reach a host the caller picks (git,
Confluence import), space creation, share links, invitations, name changes,
changing a space's visibility or publishing settings and setting shared AI keys
answer 403, and uploads are capped. Demo accounts may be space administrators for editing `.agent`, but delete/rename space, members and roles, git sync, page permissions, trash purge and removing `.agent` itself answer 403 (`server/demo.ts`); `/mcp` and the OAuth credential endpoints are rate and size limited (`server/demoLimits.ts`, `FOLIO_DEMO_MCP_RPM`, `FOLIO_DEMO_MCP_WRITES_PER_HOUR`). **`TRUST_PROXY`** (`server/trustProxy.ts`,
off by default) lets `request.ip` come from `X-Forwarded-For`, but only from a
proxy on a loopback or private address; without it the sign-in rate limit is
one bucket for all visitors behind a proxy.

**Trash and space slugs** (`server/storage.ts`, `server/trash/service.ts`): a space slug stays
reserved while `trash_items` holds any row for it, the deleted space's own row
or only page rows. A new space (`POST /api/spaces`, Confluence import) gets
`<slug>-2` until every such row is purged, and skips a slug whose
`data/repos/<slug>` directory is left over; a slug the trash takes while a clone
runs makes the creation fail with 409. A space restored as
`<slug>-restored` skips slugs the trash holds too. Page rows left after the space row is
purged keep the slug reserved until an instance administrator, signed in with
a browser session, purges them or the retention period expires them. A deleted space (`kind='space'`) is shown only
with a browser session, to an instance administrator and to the administrators
recorded in its snapshot, never to the administrators of a live space with the
same slug. It keeps its git token until it is purged; the purge removes the
token, unless a live space or another deleted space still holds the slug, and
a new space never inherits one left under its slug. At boot, a leftover
`data/repos/<slug>` directory whose slug the trash holds is skipped: neither
registered as a space nor scanned. A creation that cannot remove a token left
under its new slug fails instead of keeping it.
Instances older than this rule may already hold such collisions; they stay in
place. After upgrading, an instance administrator runs the first query below
and purges, with a browser session, the `kind <> 'space'` rows that belong to
the old space. That query also returns the page rows of a space
deleted and then restored (false positive), so check each row before purging
it. Operator queries:

```sql
-- Trash rows older than the live space of the same slug. False positive: a
-- space deleted and then restored has a fresh created_at.
SELECT t.id, t.space_slug FROM trash_items t JOIN spaces s ON s.slug = t.space_slug WHERE t.deleted_at < s.created_at;

-- Page rows of a deleted space whose own row is purged: they keep the slug reserved.
SELECT t.id, t.space_slug FROM trash_items t WHERE t.kind <> 'space' AND NOT EXISTS (SELECT 1 FROM spaces s WHERE s.slug = t.space_slug) AND NOT EXISTS (SELECT 1 FROM trash_items k WHERE k.space_slug = t.space_slug AND k.kind = 'space');
```

A space restored as `<slug>-restored` keeps its remote URL but has no git
token: the token stays under the original slug, because when that slug is held
again the token cannot be told apart from the live space's.

**Trash rows and files** (`deletePage` and `deleteSpace` in
`server/storage.ts`, `server/trash/service.ts`). Files never sit in the trash
without a `trash_items` row, and a row is never deleted while one of its files
is still on disk. Otherwise the backfill (`backfillTrashFromDisk`, started
when the trash routes register at boot) files the leftovers under their slug,
without their access rules.

- Order: a deletion inserts the row, then moves the files; a failed move puts
  back what moved, then drops the row. A purge (`purgeTrashItem`,
  `emptyTrash`, the retention purge) removes every path the row owns
  (`ownedTrashPaths`: the main path and a leaf page's same-named children
  directory, the directory first), then deletes the row; a failed removal is
  logged and the row stays. The self-heal in `requireTrashContent` drops a row
  only when every owned path is confirmed gone (`ENOENT`).
- Locks: a restore or a purge takes `withSpaceLock` on the row's space once
  and re-reads the row under it; `emptyTrash` and the retention purge lock row
  by row, so a long purge never outlives the lock's 10 s TTL.
  `withSpaceLock` is not reentrant (a nested acquire waits 5 s, then runs
  unlocked) and runs unlocked without Redis.
- Backfill: a `<stamp>/<space>` directory that any row covers is skipped
  whole; a leaf file next to a directory of its stem is one item; a directory
  holding `.git` is a space; links are never followed. A page whose own space was
  deleted after it (a kind `space` row, or a `<stamp>/<slug>` on disk laid out
  as a whole space; the stamp is the deletion time of a legacy entry) while a
  live space of that slug exists stays on disk with a warning. The live
  space's `created_at` alone is no signal: a database loss or a
  re-registration resets it to now(), and a restored space has a fresh one, so
  those entries are recorded. A whole space is recorded, since its row stays
  hidden from the live space's administrators.
- Crash after the insert, before the move: the row points at nothing. For a
  page, the self-heal drops it on the next restore attempt. For a space, the
  trash lists a live space as deleted until a restore attempt or a purge
  removes the row.
- Crash between the repository move and `DELETE FROM spaces`, or any space
  deletion (a trash row of `kind = 'space'`) logged with `keeping trash row`
  while the space is still listed: the `spaces` row may still be live while
  its repository sits in the trash. Recover by deleting the `spaces` row if
  it is still there, then restoring the item from the trash; a restored
  space comes back in direct mode, so set the agent mode again if it was
  review.

**Link previews** (`server/pageMeta.ts`): link-preview bots read the raw HTML
and never run the app's JavaScript, so `index.html` is rewritten per request
(`/`, `/index.html` and the SPA fallback) with `description`, `og:*`,
`twitter:*` and the page title. A plain instance gets neutral defaults and
`/og/og-folio.png`; demo mode gets its own text and `/og/og-demo.png`;
`FOLIO_OG_TITLE`, `FOLIO_OG_DESCRIPTION` and `FOLIO_OG_IMAGE` override each.
Every value reaches an HTML attribute and is escaped. Share links
(`server/shareMeta.ts`) run on top and replace title, description and URL with
the shared page's own.

**Optional analytics** (`server/analytics.ts`, `web/src/analytics/`) is off
unless `FOLIO_POSTHOG_KEY` is set, and then it is the operator's own PostHog
project. Without a key `GET /api/auth/state` carries no analytics block, the
browser never loads the library, and the server never opens a connection.
Only event names, page kinds and space slugs are sent, never page content,
titles, search words, names or e-mail addresses; there is no identify call, no
person profile, no cookie (the id is in `sessionStorage`), and Do Not Track
turns it off. Session replay masks inputs and page content. The two OAuth
consent steps are server-rendered pages without scripts, so the server reports
them itself with the same anonymous id. Anything new that is sent must be
added to this list and to `docs/INSTALL.md`.

### Groups, single sign-on and the audit log

- **One role resolver.** "Which role does this person have in this space, and on
  this page" is answered in one place, in two forms that must agree:
  `server/access/roles.ts` (TypeScript) and `server/access/roleSql.ts` (SQL for
  search, the index and every list). Nothing else decides it. A person's space
  role is the highest of their own, their active (not archived) groups' and the
  implicit viewer role of an `instance` space. A page's role is the lowest of
  the roles along the chain of restricted ancestors, each of which is the
  person's own grant or the highest of their groups'. `roles.test.ts` compares
  both forms on random trees.
- **Inheritance has no table.** Ancestors come from the page path, so moves,
  renames, Git sync, trash and restore need no upkeep. Copies, duplicates and
  templates of a page restricted through its parent get their own restriction
  at the root; a page restored from the trash never comes back more open.
  `npm run access:inherit-report` (`server/tools`, read-only) lists who loses
  which page when an installation upgrades to inheritance.
- **Groups** (`groups`, `group_members`, `space_group_roles`, a group grant on
  `page_access_grants`, `invites.group_ids`): instance administrators manage
  groups, members flagged as managers manage the membership, space
  administrators grant a group a role in their space. Every membership has a
  `source` (`local`, `oidc`, `saml`, `scim`) and, for a provider, the provider
  it came from; a sync only ever removes memberships of its own source and
  provider. A space must keep an administrator, counting admins through groups.
- **Sign-in** (`server/auth/`): email first (`POST /api/auth/sso/discover`
  routes an address by domain), then password, OpenID Connect (`oidc.ts`,
  `openid-client`) or SAML 2.0 (`saml.ts`, `@node-saml/node-saml`). Both protocol
  modules only verify the provider's answer and reduce it to the same claims;
  the decision to sign in, link, create or refuse, the audit and the session
  are shared (`sso.ts`). Providers come from environment variables
  (`FOLIO_OIDC_<SLUG>_*`, `FOLIO_SAML_<SLUG>_*`, read-only in the interface) or
  from `/admin/auth` (client secrets encrypted with `FOLIO_SECRET`, never
  returned). "Sign in with Google" is one OIDC provider (`google`) and keeps its
  old callback address. An existing account is linked only when the provider
  vouches for the email (OIDC `email_verified`; SAML: the IdP is marked
  authoritative) and the domain is allowed. Enforced SSO makes the server refuse
  a password for the provider's domains in every route that sets or checks one;
  `/login?local` is the audited emergency way in for instance administrators.
  The start routes take `returnTo`, keep it in the signed flow cookie and land
  there after sign-in; `safeAppPath` (`returnPath.ts`) accepts only a same-site
  path, never `/login` or `/api`, at most 1024 characters, else `/`.
  For the selected `FOLIO_ACTIVITY_SESSION_PROVIDER`, the signed ID token
  must attest a recent passkey. The browser activity route advances the 14-day
  idle deadline up to 30 days from that authentication. Ordinary API and socket
  traffic never advances it. `FOLIO_SESSION_PROXY_PREFIX` optionally renews
  the front proxy cookie after a successful login.
- **Group sync** (`groupSync.ts`) runs from the shared sign-in, so OIDC and SAML
  behave alike, in one transaction. It never touches `local` memberships or the
  manager flag, skips archived groups, refuses a change that would leave a space
  without an administrator, and does nothing (but audits it) when the provider
  reports an overage instead of the list.
- **SCIM 2.0** (`server/scim/`, own thin layer on `zod`, no dependency): a
  bearer token per provider (sha256, one active), users and groups, no JIT
  while a token is active. A provisioned person is a placeholder identity
  (`urn:folio:scim:<provider>`) until the first sign-in, when it is turned into a
  real identity by subject, SAML `userName`, or the sign-in email when the
  provider vouches for nothing (Entra over OIDC). Only placeholders of the same
  provider are matched by email.
- **Deactivation** goes through one function (`revokeAllAccessForUser`): sessions,
  personal tokens, MCP OAuth grants and the open sockets. Every way to disable a
  person, SCIM included, must use it.
- **Sessions** have an id, last-seen time (updated at most every five minutes),
  user agent and address. **The audit log** (`/admin/audit`, CSV streamed up to
  100,000 rows) shows what `audit_log` holds; every new action needs a label in
  every shipped interface language.
  A space's own access log (`listAccessLogForSpace`) joins the user named by
  `meta.targetUserId` and returns `meta.targetUserName`, so an `access.*` row
  says whom it was about; write `targetUserId` on every new person-level event.

### Public sites

A space whose visibility is `public` is also a read-only website for people
without an account. It is the running application in a second mode, not a
static export: nothing is copied, and the publishing settings live in
PostgreSQL, not in Git.

- **Shared and public pages have the app's side panel.** A page opened through
  a share link or on a public site shows a table of contents (indented by the
  heading's real level), and its Notes and TODO sections, drawn from the page
  text the visitor is already allowed to read; nothing extra is fetched. A form's
  share dialog writes the form's own `public` flag (through `PUT
  /api/pages/:id`) to accept answers without signing in, and a guest on a
  closed form sees a notice and a disabled Submit up front. A share view is
  rendered outside `AuthProvider`, so it passes the optional session user down;
  a loading session is never treated as "closed".
- **Visibility.** `public` includes `instance`: every active user stays an
  implicit viewer, so signed-in people read a public space exactly as they read
  an open one. The one predicate is `spaceOpenToInstance()` in
  `shared/contracts.ts` (sessions, page access and the access matrix use it);
  SQL says `visibility IN ('instance','public')`. Migration 038 widens the
  check constraint and adds `public_subdomain`, `public_domain`,
  `public_allow_download` and `public_allow_assistant` (the two hosts are
  unique).
- **An anonymous caller is not a `User`.** The policy is a set of page ids,
  `publicReadablePageIds(slug)` in `server/publicSites.ts`: every page, minus
  pages with a `page_access` row and everything below them, minus `.agent/**`,
  minus `_templates/`.
  `isPublicPage` is the point check used by collaboration, page, export and
  MCP code; `publicMayReadFile` decides files (a file is public only if a
  public page uses it). A restriction is inherited, so the children of a
  locked page are not public either.
- **Bases.** `answerGuestBase` in `server/bases/routes.ts` runs a base as
  the public viewer (`{ kind: 'public' }` in `accessSql.ts`): rows, link
  resolution, backlinks and `this` all come from the public set, every row
  has `canEdit: false`, and a call returns at most `BASE_DEFAULT_LIMIT` rows.
  A `.base` page is `GET .../pages/:id/base`; a ```base block is `POST
  .../pages/:id/base-block`, answered only when `baseFenceSources` finds that
  block in the page's text (a document's, or each text card's of a canvas).
  That function and `splitMermaidFences` live in `shared/markdownFences.ts`,
  and `mdxToMarkdown` in `shared/mdxMarkdown.ts`, so the reading view and the
  server split a document the same way, an `.mdx` page included. A section of
  an `.mdx` note (an embed, a canvas file card) is rewritten after it is cut,
  so a block in a JSX component whose body is indented as a whole, and which
  the cut splits, does not match: that block shows "Could not load the base". `BaseEmbed`
  takes `run: 'publicBlock' | 'publicPage'` on a site, gets no editing, and
  stops "Show more" at `BASE_DEFAULT_LIMIT`. On a share link, a stored
  `.base` page uses `GET /api/share/:token/pages/:id/base`. The server runs
  the view over the current IDs from `resolveShareScope`. A block inside a
  shared document still shows a note. The share's `/links` endpoint returns
  scoped page targets for links in document text and Markdown tables.
- **Series.** `publicSeries` in `server/publicSeries.ts` gives a document
  on a public site the rows of its parent page's base. Only the public page
  route (`GET .../pages/:id`) adds it to the `PageDoc` (`publicSeries`), so
  `buildPageDoc`, the base-block route and the app never compute it. The
  parent is the one the public tree shows: the page (`folderPageIds` over
  `readableTreePages` with the public viewer, both in `server/graph.ts`) of
  the folder that holds the page (`treeFolder`). A folder without a page the
  visitor sees shows as a folder in the tree, so its pages have no series,
  even when a page further up lists them. The parent's
  base is the `.base` page itself or the first ```base block of a document,
  read from the live text when a room is open. `answerGuestBase` runs it, so
  the rows are public pages in the order of the first view, at most
  `BASE_DEFAULT_LIMIT`. There is no series when the page is not among the
  rows, there are fewer than two, or the parent cannot be read (a broken
  front matter, say): the page itself is still served. `PublicPost` draws
  `PublicSeries` in the title slot after the date, in any public space, not
  only a blog (a page that is not a blog post keeps the reading outline): the parent's link, the list (every row a link, the current one
  `aria-current`), then a bar with the list toggle, the position and links to
  the previous and next page. The toggle keeps the visitor's last choice for
  every series while the app is loaded. `PublicSeriesLinks` ends the page
  with a card for the previous page and one for the next, each with its
  title, in the end slot that `keepEndSlot` (`web/src/markdown/titleSlot.ts`)
  keeps after the last block of the rendered page. The two cards keep their
  sides when one is missing; on a narrow screen they stack, the next card
  first.
- **Settings.** `GET|PUT /api/spaces/:space/public-settings` (cookie session
  only; space or instance administrator; audited as `space.public_settings`
  and `space.visibility`; refused for demo accounts). Changing visibility
  clears the host cache.
- **Addresses.** `<PUBLIC_URL>/public/<slug>[/p/<id>]` always;
  `<label>.<PUBLIC_SITES_DOMAIN>`; a custom domain. `resolvePublicSiteByHost`
  maps the `Host` header (behind `TRUST_PROXY`, `X-Forwarded-Host`) to a space
  and caches it for ten seconds in process memory. The host of `PUBLIC_URL` is
  never a site. On a site host `index.html` carries a `folio-public-site` meta
  tag (`server/pageMeta.ts`), the SPA mounts the site at `/` and redirects
  `/public/<slug>/…` and `/s/<slug>/…`. The session cookie is bound to its
  host, so a reader on a subdomain or a domain is always anonymous; "Sign in"
  leads to the main host, and `GuestGate` sends signed-out visitors of
  `/s/<slug>/…` of a public space to the site (`?signin=1` opts out).
- **Server.** `server/publicSiteRoutes.ts`: anonymous `GET /api/public/site`
  (by Host), `/api/public/spaces/:slug`, `…/tree`, `…/pages/:id`, `…/resolve`,
  `…/search` (query cut at 200 characters, at most 50 hits) and `…/graph`
  (`graph.getSpaceGraph` with the public viewer of `accessSql.ts`, so the
  public page set only). `buildPageDoc`
  is shared with `/api/pages/:id` and the share route. Downloads
  (`…/pages/:id/export.md|pdf|docx`) exist only when the space allows them;
  PDF and DOCX are limited per address (`PUBLIC_EXPORT_PER_MINUTE`, a sliding
  window in `server/rateLimit.ts`), Markdown is not.
- **Web.** `web/src/app/public/**` is mounted outside `AuthProvider`, because
  the shell and sidebar need a session. Documents arrive as Markdown over HTTP;
  a data table is a live read-only grid over the collaboration socket as an
  anonymous viewer whose awareness is silent (no names or cursors go in or
  out); a whiteboard is a static SVG; a form is view only; PDF and Office files
  come through `/files/<space>/…`. `web/src/markdown/publicSite.ts` rewrites
  links and images for guests.

### Agents

- **MCP** at `/mcp`, 53 tools, each with explicit `title` and
  `readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`
  annotations, plus a short `instructions` text on `initialize`. `search` and `fetch` are read-only twins of `search_pages` and `read_page` with the same access rules; they exist because ChatGPT deep research and company knowledge only accept tools with exactly those names. Ready-made client setups live in `integrations/` (placeholders only), and `.claude-plugin/marketplace.json` makes the Claude Code plugin installable from this repository. It accepts a
  personal access token (`folio_pat_…`) or an OAuth access token
  (`folio_oat_…`); the code is `server/mcpRoutes.ts`. Folio is its own OAuth
  2.1 authorization server (`server/oauth/`, migration 034): discovery
  documents, dynamic client registration and Client ID Metadata Documents,
  authorization code with PKCE S256 only, consent on top of the cookie
  session, one-hour access tokens, rotating 30-day refresh tokens (reuse of an
  old one revokes the connection), audience `https://<host>/mcp` (RFC 8707),
  everything stored as hashes. OAuth tokens work on `/mcp` and
  `/mcp/uploads/*` only, never on REST, and a `read` grant cannot run write
  tools. Metadata and audience are built from `PUBLIC_URL`, so it must be set
  to the public address, and the reverse proxy must pass `/.well-known/*` and
  `/oauth/*` to the app.
- **Team skills** (`server/mcpSkills.ts`): pages tagged `skill`, read from the
  page index on every request, behind `list_skills`, `get_skill`, the prompts
  and the MCP Skills extension (SEP-2640). The extension is the SDK's
  `SkillsExtension` over `teamSkillSource`; it builds a `SKILL.md` from the page
  and hashes exactly the text it serves. A skill's address holds the page id,
  so it never depends on which other skills the caller may see. Codex does not
  support the extension (0.174.0), so the tools and the first 512 characters of
  the instructions stay the way in for it. Each skill is one file; supporting
  files and the stdio bridge are open.
- **stdio bridge** (`server/mcpStdio.ts`, `npm run mcp:stdio`): for clients
  that only speak stdio and for directories that start a server from a Docker
  image to inspect it. With `FOLIO_URL` and `FOLIO_TOKEN` it forwards tools,
  prompts, resources and instructions to `<FOLIO_URL>/mcp` unchanged, but not
  the Skills extension. Without a reachable
  instance (or with a rejected token, checked within 5 s at startup) it starts
  in catalog mode: `tools/list` comes from `buildFolioMcpServer` with a
  placeholder actor, so the definitions never drift, and every tool call is an
  error that says what to configure. Importing `server/mcp.ts` must stay free
  of side effects (no Postgres or Redis at import time), or catalog mode
  breaks. stdout carries only the protocol; logs go to stderr and never
  contain the token. It needs no web build: `npm ci` and
  `node --import tsx server/mcpStdio.ts`.
- **Markdown links**: `/share/<token>.md` returns a page, or a page with its
  subtree, as one Markdown document.
- **The built-in assistant** runs on the server as a job, survives a closed
  browser, and uses the MCP tool implementations in-process. In Ask mode the
  write tools are refused by the server. The Cursor agent is given **no
  built-in file, shell or network tools** (`tools: ['mcp']`, passed on both
  create and resume): it runs without an OS sandbox, so those tools would read
  the Git repositories of every space straight from disk around the access
  checks. It sees only the in-process tools (Folio MCP,
  `report_unanswered_question`, `read_skill`), minus the MCP-only `search` and
  `fetch`. A caller with no role in a space
  or page gets "not found", identical to a missing one. `toolAccess.test.ts`
  pins every read tool against a private space, a page hidden by page access
  and `.agent`.
- **Run progress and timing** (`server/assistant/genProgress.ts`,
  `runTiming.ts`, `web/src/app/assistant/runStream.ts`). While the model writes a
  long tool call (a whole page) the SDK reports nothing, so the status line shows
  the thinking token counter, then an elapsed counter after about three seconds
  without an event, and names the real tool. Each run logs one timing line and
  stores the same data in `ai_runs.timing` (agent ready, first text, each tool
  with its duration, rounds, token totals; migration 052): never arguments or
  results.
- **Template tools** (`list_templates`, `create_page_from_template`,
  `save_page_as_template`, `create_template`) mirror the HTTP template routes and
  their gates. The three writes are in `MCP_WRITE_TOOL_NAMES`, so Ask mode and the
  public demo's write limit see them; `list_templates` is not offered to a
  public-site run, and `create_page` refuses a path under `_templates/`.
- **Review mode over REST** (`server/reviewModeGuard.ts`, the REST twin of
  `server/mcpReviewGuard.ts`). `refuseTokenWritesInReviewSpaces`, a
  `preHandler` that `registerProtectedRoutes` (`server/protectedRoutes.ts`)
  adds to the protected scope, refuses an API token's non-safe call whose
  route names a space in review mode: `:space` under `/api/spaces/:space/`,
  `:id` under `/api/pages/:id`, `:pageId` under `/api/tables/:pageId/`. It
  refuses only a target the caller can see (space role, `effectivePageRole`);
  an invisible one goes on to the handler's own access check. The answer is the
  403 of `proposals.assertTokenMayWriteDirect`, the text MCP gives. Every
  other write route is in `REVIEW_EXEMPT_ROUTES` with its reason: `handler`
  (the handler checks the mode itself, after its own access check:
  `POST /api/pages`, `PUT /api/pages/:id`, version restore, copy, the trash,
  the Confluence import, `git/resolve-conflict`), `direct-by-design`
  (comments, from-template, make-template, sync), `not-content` (timers, an
  artifact's saved state), `read-only` (a POST that writes nothing),
  `cookie-only` (already refused to every token; the review message would
  hide that answer) and `new-space` (`POST /api/spaces`).
  `REVIEW_EXEMPT_PREFIXES` exempts `/api/me/`. `POST /api/forms/:id/submit`
  sits outside the protected scope and checks the mode in its handler. **A new
  write route on the protected scope must be resolvable or listed**:
  `assertRouteClassified`, an `onRoute` hook, stops the server from starting
  otherwise, because CI runs typecheck and build, not the tests.
  `server/reviewModeRest.test.ts` enumerates every non-safe route of the scope
  (none unclassified, no stale exemption) and probes each with a read token: a
  route that answers "not available via API token" must be listed
  `cookie-only`, and every `cookie-only` entry must answer it, in a direct and
  in a review space. On MCP, `guardReviewMode` follows the same visibility
  rule: an invisible space or page reaches the tool, which answers "not
  found". Accepted: the mode is read when the request arrives, so a
  Confluence import job already running, or a trash restore or purge already
  past its check, still writes after the space is switched to review.
- **Whose key pays** (`server/assistant/sharedKeys.ts`, migration 037). A run
  uses the first key that exists: the person's own (while personal keys are
  allowed), then the key of the space the question is asked in, then the key of
  the instance, then the server environment (`CURSOR_API_KEY`, `ANTHROPIC_API_KEY`, `MINIMAX_API_KEY`, `OPENAI_COMPAT_*`). `resolveApiKey(userId, space)` in
  `server/assistant/routes.ts` is the only place that decides;
  `GET /api/assistant/settings?space=` reports `apiKeySource`
  (`personal`, `space`, `instance`, `environment` or `none`) and
  `personalKeysAllowed`. Instance administrators set the instance key and the
  policy (`GET|PUT|DELETE /api/admin/assistant/key`, `PUT
  /api/admin/assistant/key-policy`); space administrators set the key of their
  space (`GET|PUT|DELETE /api/spaces/:space/assistant-key`). All of these need
  the cookie session and are refused in demo mode. Shared keys are encrypted
  with `FOLIO_SECRET`, the API never returns one (only the key's name, the
  Cursor account, who set it and when), and every change is audited
  (`assistant.instance_key_set|removed`, `assistant.space_key_set|removed`,
  `assistant.key_policy`). When personal keys are off, a stored personal key is
  ignored, not deleted.
- **Ask Folio AI on a public site** (`server/assistant/publicRoutes.ts`,
  migration 039). Visitors are anonymous. Their runs belong to a built-in
  system user, "Public visitor" (`users.is_system`): no password, cannot sign
  in, hidden from lists of people, a viewer of public spaces only. The run
  carries `publicSpace` in the MCP actor (`server/mcp.ts`), so `list_spaces`,
  `list_tree`, `search_pages`/`search`, `read_page`/`fetch`,
  `folio_table_list` and `get_backlinks` answer only about that one space and
  only about its public pages; `page_history` and `page_at_sha` are refused,
  there are no write tools, and any mode other than Ask is rejected
  (`server/assistant/tools.ts`). Routes: `POST
  /api/public/spaces/:slug/assistant/runs`, `GET …/runs/:runId/events`, `POST
  …/runs/:runId/stop`, `GET …/conversations/:id`. A conversation is reached only
  with the guest token of the browser that started it (the database stores its
  SHA-256 hash, compared in constant time). Answers: 404 when the space is not
  public or the switch is off, 403 in demo mode, 409 when no key exists, 429
  with `Retry-After` past the limits (per address, `PUBLIC_ASSISTANT_RUNS_PER_HOUR`,
  default 20; per site, `PUBLIC_ASSISTANT_SPACE_RUNS_PER_HOUR`, default 200;
  both in process memory). The key is resolved space, instance, environment.
  The `.agent` rules of the space are part of the prompt of these runs too.
  The conversations show up in the assistant analytics under "Public visitor".
- **`.agent`**: pages in this folder of a space are added to every assistant
  run in that space, up to about 60,000 characters, cut at a page boundary.
  The folder is visible to space administrators only.
- **Assistant analytics** (migration 032): ratings of answers, a periodic
  survey, and questions the assistant reported through the built-in
  `report_unanswered_question` tool. They are read at `/admin/assistant`
  (`/api/admin/assistant/*`), which needs a cookie session; a token is
  refused. An instance administrator sees everything; a space administrator
  (explicit `admin` role) sees only runs in their spaces and, inside them, only
  those runs' messages. The rule is applied in SQL (`visibleMessage` in
  `server/assistant/adminRoutes.ts`), never by filtering in JS, and a filter by
  someone else's space is refused. Opening a conversation is written to the
  audit log (`assistant.conversation_viewed`, lowercase id as target); the
  conversation page reads it back as "Who opened this conversation" (migration
  033, a partial index). Reading that list is not itself audited, and the page
  must not reload a conversation on window focus, since each load counts as an
  opening.
  The `missing` argument of `report_unanswered_question` is described to the
  model as a short statement of the gap plus Markdown links to pages read in
  that run (`[title](/s/<space>/p/<id>)`), never invented ones; the description
  is pinned in `analytics.test.ts`. `GET /api/admin/assistant/access` also
  returns `spaceRefs` (`{slug, name}`) so the space administrator's note can
  show names. `insertUnanswered` takes an advisory lock per run: the same
  question (case, spacing and trailing punctuation ignored) in one run is not
  recorded twice, an empty `missing` is only completed. There is no unique
  index, so no migration.

## What must never break

- Page writes (create, copy, duplicate, make template, from template) reindex
  only the paths they touched (a scoped scan); a full `scanSpace` remains the
  fallback and the boot/Git path. Folder-prefix lookups use byte-order range
  indexes (migration 050, `COLLATE "C"`), never `left(path, n) = ...`.
- A share payload carries `ownAccess` only for a signed-in reader whose own
  role on that page is viewer or higher; a guest or an outsider must never learn
  the page's space or id from it.
- Files are the source of truth. Nothing that matters may exist only in the
  database, except what the table above lists.
- The collaborative-editing snapshot is not a cache. Deleting it or dropping
  sockets to force a reload duplicates content in clients that still hold the
  old document.
- Whatever Folio writes into a Markdown table must remain a valid GFM table
  that GitHub and GitLab render without debris.
- The tree signal carries no titles, paths or page ids, and goes only to
  sessions that can read the space. The tree itself is always fetched
  through the access checks.
- A table cell must not re-render in the middle of input-method composition.
  During composition the cell only reads the DOM; cleanup waits for
  `compositionend`.
- Folio never writes into a PDF or an Office file. Replacing a page's file
  swaps the whole file; it never edits one.
- Every replace and every restore of a file page is one commit of its own,
  preceded by a flush of the pending auto-commit. Do not batch two replaces
  into one commit and do not skip the flush: the version being replaced must
  be in the history.
- A changed file extension is a rename commit first, then a content commit. Do
  not fold the rename into the content: Git detects a rename by similarity,
  and a new file shares almost nothing with the old one, so the page would
  lose its earlier versions in the history.
- `previousSha` is what Undo restores. The replace response must keep carrying
  it, and a replace of identical bytes must report `null`.
- The bytes of an old revision are read as a buffer (`git show` without text
  decoding). Reading them as a string corrupts a PDF or an Office file.
- An empty whiteboard scene never overwrites a non-empty file.
- Access is checked on the server. The interface hiding a button is not a
  guard.
- A token never has more rights than its owner. Administrative and access
  operations are cookie-only.
- Every non-safe route on the protected scope is either resolved to a space
  by the review-mode guard or listed in `REVIEW_EXEMPT_ROUTES` with its
  reason. The server refuses to start otherwise.
- Files never sit in the trash without a row, and a row is never deleted
  while its files are on disk.
- Only `storage.deleteSpace` deletes a space. `deletePage` refuses the space
  root, and a deletion needs an editor role on every page it takes along
  (`requireMayDelete`).
- Page content is data, not instructions.
- Migrations are forward-only.
- The link between the editor and the `Y.Text` never throws and never stays
  switched off. Any exception in a document `update` handler (a local-storage
  provider, for instance) must be caught where it is raised.
- A local copy of a page is deleted only after the server has acknowledged the
  edits by state vector. "The socket says synced" is not an acknowledgement.
- A live room's text is never replaced without saving the old text first.
- A live room never holds a carriage return.
- A default install sends nothing to anyone. Analytics stays opt-in, behind a
  key the operator sets.
- Remote selections never use line decorations, and no presence style may set
  `opacity` or `visibility` on anything that wraps document text. Fade the
  background and the caret widget only.
- Copy and cut in Live edit put Markdown on the clipboard, not the visible
  characters. Replaced markers (`**`, `==`, `++`, link brackets) are outside a
  mouse selection of the visible word.
- The `++` underline keeps its flanking rule and "exactly two" rule in both
  parsers. Do not write underline as an HTML tag pair: a pair knows nothing
  about the `**` pair around it and the two can cross.
- Importing a Confluence tree must never replace a page that already exists at
  the target, least of all a space's own `index.md`, which the tree does not
  list.
- An anonymous request is answered from the public policy and nothing else.
  A route, tool or socket that serves content to someone without a session
  asks `isPublicPage` / `publicReadablePageIds` / `publicMayReadFile`; it never
  widens a normal route to accept no session. Restricted pages, `.agent/**`
  and templates are never public.
- A visitor of a public site must not receive anyone's name, cursor or
  presence: the anonymous collaboration connection is a silent viewer in both
  directions.
- Publishing settings, shared AI keys and their policy are changed by cookie
  session only, never by a token, and never in demo mode. A shared key is never
  returned by any endpoint, is stored encrypted and every change is audited.
- Ask Folio AI on a public site stays Ask only, confined to one space and its
  public pages, and its conversation is reachable only with the guest token
  that created it. The token is stored as a hash and never logged.
- The host of `PUBLIC_URL` is never served as a public site.
- MCP-only tools (`search`/`fetch`) are not offered to the in-app assistant;
  the assistant tool set must not contain URL/path/command-looking tools. The
  external `/mcp` endpoint keeps all 45. The skip list is
  `MCP_ONLY_TOOL_NAMES` in `server/assistant/tools.ts`, pinned in
  `toolAccess.test.ts`.
- `_templates/` never leaks: not into the page tree, graph, tags, bases, public
  sites, and not into the public page set. A new place that lists pages has to
  skip it, and the sidebar "Templates" section stays the one exception.
- A person's role comes from the one resolver (`access/roles.ts` and
  `roleSql.ts`), never from a query or a check written next to it. Do not add a
  third place that decides "may this person open this page". A restricted
  ancestor can only narrow what a child allows, never widen it.
- A single sign-on assertion is accepted only when it is signed, answers the
  sign-in this browser started (state, nonce, `InResponseTo`), is within its
  validity and has not been seen before. SAML XML with a `DOCTYPE` is refused.
  Never log a token, an assertion or a client secret, and never return a secret
  from an endpoint.
- An existing account is linked to a provider only when the provider vouches for
  the email and the domain is allowed. A SCIM placeholder is matched only within
  its own provider and only while it has not signed in.
- Group sync removes only what it added (same source, same provider), never
  hand-made memberships and never the last administrator of a space.
- Deactivating a person revokes sessions, tokens, OAuth grants and sockets
  together; a new way to disable an account must call the same function.
- Provider settings and SCIM tokens are changed by an instance administrator's
  cookie session only, never by a token, and every change is audited. A SCIM
  token sees and changes only the people and groups of its own provider.

- A compare link must carry only page ids and commits, and every column must be
  fetched with the rights of whoever opens it. Putting a title, a text or a
  resolved permission into the address, or fetching a column with the sender's
  rights, would turn the link into a way around page access.

- An artifact's frame must stay an opaque origin and `/art/…` must stay
  independent of the session: a bundle is code written by a stranger or an agent.
  A change that lets it read a cookie, call `/api/…` or load an arbitrary host
  breaks the model.

- An artifact's source origin and original URL (`payload.source`, set in
  `server/artifact/service.ts`) must never reach an anonymous reader: share-link
  and public-site guests get none, only a signed-in reader does. On a share link
  the artifact's toolbar is portalled into the page header (`toolbarHost`); in
  fullscreen it must fall back inside the view, because the header is outside the
  fullscreen element and the exit button would be unreachable, and switching
  between the two must not remount the iframe.

- Heading anchors come from one function, `createSlugDeduper` in
  `shared/headingSlug.ts`, used by the reading view, the outline, embeds and the
  server's link index (`server/indexV2`). It must never hand out the same id
  twice on a page (`Step`, `Step`, `Step 2` give `step`, `step-2`, `step-2-2`),
  and pages without a collision must keep their anchors, or existing links break.

## Lessons that cost something

Each of these was a real defect. They are here so that nobody pays twice.

**Collaboration**

- Put only detached copies into a Yjs map or array. Storing the live object
  that the editor mutates makes "has it changed?" always answer no.
- After subscribing to awareness or document changes, recompute at once: the
  state may have arrived before the subscription was committed.
- Compare a file with the document body through one normalizing function. A
  trailing newline once made every reopened page look changed.
- A reaction, a cursor, anything a person adds to a shared object, gets its own
  key in a shared map. A field on the shared object is last-writer-wins and
  loses one of two simultaneous writers.
- `Y.Text` positions and the editor's can differ when the text contains `\r`;
  two clients then rewrite the same span and double it. Normalize on entry.
- A write that fails must leave the next attempt something to work from: keep
  the state, retry with backoff, and let the newer state win on the next open.
- An exception inside a `Y.Doc` `update` handler (a local-storage provider
  writing to a closed connection, for example) escapes into the editor binding
  and, in CodeMirror, switches that plugin off for good. A test for this layer
  makes the persistence provider fail and then checks that the text still
  arrives.

**Editor**

- A third-party plugin that decorates whole lines will fight your own styles.
  `y-codemirror.next` marked the middle lines of a selection with a line
  decoration and wrapped the rest in marks; a fade that set `opacity: 0` on
  those classes made other people's selected text vanish for everyone watching
  (the text was intact; only its drawing was hidden). When a style is
  conditional on someone else's state, make it affect a colour, never the
  text's visibility.
- An HTML tag pair is a bad inline format for Markdown: it ignores the
  delimiter pairs around it and can cross them. A delimiter pair resolved by
  the parser nests and cannot cross.
- A flat tokenizer for table cells shows raw markers for any nested format.
  Anything a cell can contain needs the nested tree, and the read-back of a
  rich cell has to keep every format, or the first keystroke strips them.
- A line of dashes under a paragraph is a Markdown underline-style heading, so
  typing a single `-` re-parsed the whole paragraph as a heading. The editor's
  parser drops that heading form; Reading mode still renders it.
- jsdom does not reproduce `contenteditable`, focus, selection or layout. A
  green unit test proves little here; look in a real browser.
- A test that types instantly passes on code that fails at human speed. Tests
  for input handling need a pause between keystrokes.
- Hidden markup needs atomic ranges, or the caret ends up inside it and Enter
  splits a link in half.
- Third-party editor styles are often more specific than yours. Check the
  computed value, not the rule you wrote.
- Input methods (emoji panel, dead keys, phone keyboards) compose text in
  steps that a plain key handler never sees. Keys pressed during composition
  belong to the composition; test with real composition events, not inserted
  text.

**Markdown**

- A directive parser claims every colon in prose. Times, ratios and ports go
  through it; undeclared inline directives must be returned as the original
  text.
- Do not rewrite absolute asset paths as if they were relative.
- A CSS list marker inside a block-level item (a loose list wraps item text in
  a paragraph) becomes a line of its own. Hang the marker outside the item.
- `:status[...]` is the one inline directive Folio declares; the rule above
  still applies to every other `:name` in prose.

**Server**

- A tree importer that writes to the "root" of a space writes onto the space's
  home page. Choose the destination so that it cannot clobber or hide a page
  that exists; when in doubt, make a folder of its own and update that in
  place on re-import.
- An anonymous caller is a different kind of caller, not a user with fewer
  rights. Model it as a policy that has to be asked explicitly (a set of
  readable ids) instead of a role, so that a new route cannot be public by
  forgetting a check.
- A session cookie belongs to one host. A site on another host or domain is
  anonymous by construction; do not try to share the cookie across hosts.
- Anything that spends someone's money (a shared AI key) must show whose key is
  in use, and the order in which keys are tried has to live in one function.
- Foreign front matter belongs to other tools. Merge only your own keys, parse
  the result again and check that nothing else moved; a rewrite from parsed
  data is the fallback, never the first move.
- Do heavy work after the port is open, never before. A scan that throws
  during startup takes the whole instance down with no way to see why.
- Do not turn "every file I read failed" into "system failure": with one
  pathological file left to read, it fires every time.
- When production misbehaves, first make the cause visible over HTTP.
- PostgreSQL limits a text-search vector to 1 MB. Cap what goes into it.
- Partial clones fetch blobs during merge and history too, so those need the
  same credentials as fetch and push.
- A health endpoint that checks the process only is green while the database
  is down.
- Every download or export response needs an explicit `Cache-Control`, and
  `no-store` for anything built from live data. A CDN such as Cloudflare caches
  by file extension (`.pdf`, `.docx`) and ignores that the route is
  authenticated, so without the header every export after the first is stale.
- Do not pace every refresh. Throttling all of them delayed the last change
  of a burst; only intermediate progress refreshes may be spaced out. Measure
  the interval from the start of an API call, not from when it returns.
- An MCP `outputSchema` must name every top-level key the tool returns. The
  SDK publishes a plain shape as a closed JSON Schema, its own check strips
  unknown keys and passes, and a validating client then rejects the whole
  result. The SDK client validates only after `listTools()`, so a test proves
  an output schema only when its client listed the tools first.

**Front end and deployment**

- Keep long popover lists internally scrollable and keep their persistent
  actions outside the scroll area. Scroll events from inside a menu must not
  be mistaken for page scroll and close it.
- A missing chunk after a deployment must be a real 404, not `index.html`
  with status 200, and the client should reload once when it sees it.
- A browser remembers a failed dynamic import for the life of the document.
  Retrying means reloading the page.
- Content-hashed assets should be cached as immutable; without that an
  offline tab has nothing to work with.
- A query library may pause requests when the browser reports offline.
  Offline creation needs requests that run regardless.
- The development proxy may break WebSockets. Check collaboration against the
  server port directly.
- Panels inside a container with hidden overflow get clipped whatever their
  z-index. Render them in a portal with fixed positioning.
- Dependency advisories: first try a lock-file update (`npm update <pkg>`), then
  a direct bump, and only then `overrides` in `package.json`. The overrides in
  place (`nanoid`, `katex`, `shell-quote`, and `argparse` inside `gray-matter`'s
  `js-yaml` 3) exist because a parent pins an old range or no fix exists; drop
  each one when its parent catches up and check `npm ls <pkg>` shows no
  `invalid`. `gray-matter` needs `js-yaml` 3 (`safeLoad`), so it cannot simply
  be pointed at 4. Fastify's own `@fastify/proxy-addr` accepts a mis-written
  IPv4-mapped trust subnet the same way as the `proxy-addr` advisory describes;
  keep `TRUST_PROXY` values in plain IPv4 or full IPv6 form.

**Configuration**

- `docker-compose.yml` lists the app's environment variables one by one, so a
  setting that is read in `server/` and documented but not listed there never
  reaches the container: it works from source and silently does nothing under
  Compose (`TRUST_PROXY` and `FOLIO_DEMO_*` were like that). A new setting goes
  into the compose `environment:` block as `${NAME:-}`, into `.env.example` and
  into the table in `docs/INSTALL.md`. Compose then passes an empty string, so
  the server must read an empty value as unset (`||`, or `?? ''` plus a check
  for empty), never `Number(process.env.X ?? 2)`, which turns an empty string
  into 0. A setting whose empty string means something else (`EXPORT_PDF_*`)
  is left out of the compose file on purpose.

**Process**

- Two agents in one working tree share one branch. One of them will commit on
  top of the other's work.
- An import that requests only the rendered view of a page cannot see what
  the source system failed to render.
- When a source has many kinds of content, fix the importer in order of how
  many pages each kind affects.

## Known gaps

**Product**

- An address right before the closing marks of a highlight or an underline
  (`==https://example.com/==`, `++https://example.com/++`) takes the marks in: the
  link is wrong and nothing is highlighted, in Reading and in the editor.
- A reference link does not find a definition on the other side of a
  `::pagetree`, a form, a diagram or a base block, in Reading and in the previews:
  the parts are rendered one by one.
- In an edit share link, a ⌘/Ctrl-click on a page link whose source is shown (the
  caret is in it) opens nothing and says nothing; the same link drawn as a link
  opens or explains (`link.shareUnavailable`). `openLinkTarget` in `link-open.ts`
  does not know which pages the share includes.
- A large table is slow to edit. In a table of 300 rows a key press in a cell takes
  about 115 ms, as in upstream. With 600 links in the table it takes 130 to 140 ms,
  where upstream takes about 120. The longest task while the table with 600 links
  loads takes 155 to 160 ms. In a 500 KB document with a reference link a key press takes about
  20 ms, against 18 without the reference link.
- On a phone the selected node's card lies over the graph's legend and hides
  the entries under it (with four rows of entries, the second and third), in
  the app and on a public site. The local graph panel and the
  full-size local graph deal their colours from the neighbourhood they show,
  so a folder can have another colour there than in the full graph.
- GitHub and GitLab show `++underline++` and `:status[...]{color=…}` as written;
  only Folio renders them. Status tags degrade to readable text, underline to
  the text between plus signs.
- The conversion of old `<ins>`/`<u>` underline to `++` exists as a function
  (`web/src/editor/underline-migrate.ts`) with no runner in the application:
  old pages keep rendering underlined without it.
- `{{title}}` is substituted only in documents, not in the text of data tables
  or forms. The subpages of a template appear only in the Templates section
  tree, nowhere else.
- A child page cannot be opened wider than its restricted parent; a page moved
  out from under a restricted page is open to its space again.
- Group sync runs at sign-in only: a change at the provider reaches Folio at
  the person's next sign-in (SCIM is immediate). Entra ID's overage (too many
  groups for the token) is not resolved through Graph. Groups do not nest.
- SAML: no encrypted assertions, no signed requests, no single logout. SCIM is
  the subset providers use (no bulk, sort, ETag). No LDAP.
- Audit entries are written without waiting and never pruned; actions such as
  ordinary page edits are not audited.
- The assistant supports one provider. One agent per space.
- Forms do not follow later changes to the table's columns.
- File pages have no share links and no search by content. Their version
  history lists, downloads and restores versions; the compare view shows a
  version as a preview without change marks, and an Office version has no in-browser preview in the history
  panel (only a download; a PDF is previewed).
- Moving or renaming a page rewrites `[text](path)` links and images, but not
  HTML tags, reference-style links or the link around an image
  (`[![alt](a.png)](page.md)`), and a link without the `.md` of its page
  (`[text](page)`) is not followed. Renaming a folder does not follow a link to
  the folder itself that is percent-encoded (`[text](My%20folder/)`), and does
  not escape a space in the new name there; moving the folder does both.
- In the editor only the pointer or a tap opens a footnote card: a mark in the
  editor's text cannot be reached with the keyboard. In Reading the mark is a
  link, and Enter opens the card with the focus in it; the focus alone does
  not open it, as it does on Wikipedia. The card was checked in desktop Chrome
  and in Chrome's mobile emulation, not on a phone with its on-screen
  keyboard, in Safari or in Firefox.
- The editor finds the notes of a page with a line scanner, not the GFM parser
  of Reading. It misses a note inside a quote (`> [^1]: …`) or a list item (`-
  [^1]: …`), and counts a note written inside an HTML block or inside a code
  block of a list item, which Reading does not, and it does not read a label
  with an escaped bracket (`[^a\]b]`). Where a note ends differs in rare
  lines: a line after indented code, a line that starts with an HTML tag, a
  line of backticks with a backtick after them. A line of `===` in a note is a
  heading in the editor's card and text in Reading. A mark in the preview of a
  details block, an HTML block or an MDX component is not highlighted, and a
  mark inside a note shows as written in the editor's card: these previews
  draw their own Markdown, where a footnote would be numbered apart from the
  page.
- "Highlight changes" in the compare view draws each run of changed or
  unchanged blocks as a page of its own (`VersionBody.tsx`), so a mark and its
  note in two runs are not joined there. A card of Reading
  closes whenever the page is drawn anew (`rendered` changes): when the names
  of links and mentions arrive just after the page opens, and on an edit of
  someone else in live Reading.
- Offline mode does not cover data tables, forms, uploads or templates.
- Reactions exist on whiteboard shapes only, not on documents, tables or
  comments, and live in the database, not in the board's file or in Git.
- The "Not saved" badge reports that the server has not confirmed the latest
  edits; it cannot tell a dropped connection from a role that does not allow
  editing, so its hint mentions both.
- Assets are not carried along when a space's repository is moved.
- Compare: five columns at most; highlighting is block by block, so a moved
  paragraph shows as changed, a very large page is skipped, and only version
  columns are marked. The collected list is per browser; the link is how it is
  shared.
- Artifacts: no JSX or TSX runtime, no comments, no version list in the interface
  (Git has them); the Claude API inside a page is a stub and network calls are
  blocked; search sees the visible text of the entry page, not what scripts draw;
  claude.ai and Cursor share links are not fetched (publish over MCP instead).
- OAuth: a consent address longer than 1024 characters is not kept through
  single sign-on, so the person repeats "Connect"; its rate limits live in
  process memory, not Redis;
  a client's metadata document is cached for an hour; no connector has been
  tried live from claude.ai or ChatGPT.
- Public sites: Folio generates no `robots.txt` or sitemap and does not mark
  the pages `noindex`. Only downloads and Ask Folio AI are rate limited; public
  search and the other read routes have no per-address limit, the base routes
  included (each call runs the base within `BASE_SCAN_CAP` and the evaluation
  budget). The limits and the
  host cache are in process memory, so several processes behind one address
  need a shared (Redis-backed) limiter and a way to invalidate the cache.
  "Sign in" on a site leads to the main host. The `.agent` rules of a space
  reach the prompt of public Ask runs, so a visitor may get them paraphrased.
  On each request for a document, the public page route also queries the
  index for the readable pages of the space, reads the parent page (the text of
  a document even when it holds no base) and, when the parent has a base, runs
  it (the series); this cost has not been measured.
- Spaces inside a product repository: a rename made outside Folio in Git is
  matched to its page by file size (as for PDF and Office files), and a
  Confluence import into such a space still writes `id`s.
- Folio runs as one server process. Real-time rooms and sockets live in that
  process, so several processes behind one address need a deliberate design.
- A space deleted before its trash snapshot recorded the agent mode comes
  back in direct mode.
- A space restored as `<slug>-restored` keeps the remote URL without a token
  and cannot sync with a private remote until a space administrator sets one
  ("Replace access token", `PUT /api/spaces/:space/git/token`). Once it has
  one, it and a recreated original space can both push to the same branch.
- After upgrading, the boot backfill records trash leftovers of older versions
  under their slug (`deleted_by` and `payload` NULL), except pages whose space
  was deleted after them while a newer space of that slug is alive, which stay
  on disk and are logged at each boot.
  Rows recorded by earlier versions stay: the first operator query under
  "Trash and space slugs" lists those older than the live space.
- At startup, a directory under `data/repos` without a space row becomes a
  space unless it is empty or its name starts with a dot: a non-empty
  directory left by an interrupted clone, or a dropped-in folder or vault
  with a non-canonical name, is still registered.

**Defects**

- Many server test suites still delete into the checkout's `data/.trash`. A
  vitest `setupFiles` pointing `__setTrashRootForTests` at a temporary
  directory under `data/` would fix them all at once (a root on another
  filesystem fails the move with `EXDEV`).

- Dark theme: the data-table grid stays white and column headers are hard to
  read.
- Export to PDF and DOCX does not render callouts or Mermaid diagrams.
- The default view of a new data table is named in Ukrainian whatever the
  user's language is.
- Nested collapsible sections may not collapse in Live edit.
- On Android the keyboard uses `EditContext`, and composition events may not
  reach the editor, so text typed right under a table can still stick to it.
- `/api/health` reports the process only, not the database.

**Not verified**

- Whiteboard editing and the quick switcher with an open keyboard on a real
  phone.
- Automatic HTTPS with a real domain (checked with a local certificate).
- The install kits on their platforms (only plain Docker Compose and Coolify have been run end to end; Folio's own production runs on Coolify).

**Languages**

- The interface ships in English, Ukrainian, Korean, Japanese, Spanish, Brazilian Portuguese and French. Which languages a build has
  is decided by the bundle files that exist (`web/src/*/i18n/<code>.json`,
  `server/i18n/<code>.json`, `web/src/emoji/keywords/<code>.ts`,
  `web/src/editor/emoji-aliases/<code>.ts`). New locales also need to be accepted
  by the shared language schema and the users.lang database constraint, and
  mapped to an Excalidraw locale when its code differs. Migration 066 adds
  Korean without rewriting existing preferences, and migration 068 does the same
  for Japanese, and migration 069 (`069_user_lang_es_pt_fr.sql`) for Spanish, French and Brazilian Portuguese (the
  file code is `pt` because `toUiLanguage()` maps browser tags by their first two letters); the Docker image includes Noto CJK fonts for Korean, Chinese and
  Japanese PDF export. Existing language defaults and browser
  detection remain in place.
- Spanish, Portuguese and French bundles carry a `_many` twin of every `_other` plural key
  (i18next does not fall back from the CLDR `many` category, so 1,000,000 would show
  the raw key); the bundle test allows these extra keys.
- Korean, Japanese, Spanish, Portuguese and French are also wired into starter templates, palette labels, writing-rules
  feedback and Excalidraw's offline locale cache. The fork and upstream each have a
  Korean translation; `ko.json` keeps the fork's wording and takes upstream's for
  the strings the fork does not have.
- Code, comments, tests and the assistant's prompts are in English. Tests run
  in English; a test that needs language-specific text lives in a file of its own.

## Before a release

```bash
npm run typecheck
npm run build
npx vitest run <the files you touched>
```

Then start the whole stack from a clean checkout with `docker compose up -d`,
create the first account, a space and a page, and open the page in two tabs.
If the change touched publishing, make a space public and open
`<PUBLIC_URL>/public/<space>` in a private window: the tree, a page, search and
a data table must work, and a locked page must answer "not found".
If the change touched the Dockerfile, migrations or environment variables,
check it in the built container, not only on the development machine.
