# <img src="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/icon.svg" alt="CoLab icon" width="96" height="96" align="center"> CoLab for Storybook

[![Storybook](https://cdn.jsdelivr.net/gh/storybookjs/brand@main/badge/badge-storybook.svg)](https://main--6b084d0ac639954a18641c7a.chromatic.com)

CoLab (`storybook-addon-colab`) adds collections to Storybook. A collection is a set of stories to review together: every state of a component, the screens of a flow, or the stories a change touched. You see them at full size on a canvas you pan and zoom, arranged as a grid, in rows or in columns, or placed where you want them, at the viewports you choose, and you discuss them in threads pinned to an element, a whole story or the collection.

A coding agent connected over MCP can build collections for you ("put every Button state in a collection"), ask you questions on them, and work through your comments: each thread tells it the story file, a CSS selector, the HTML and the text of what you pointed at, which is enough to find the code.

Each collection is a JSON file in your repository, so collections can be committed, reviewed and shared like any other file.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/hero-dark.png">
  <img src="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/hero.png" alt="A collection named Design review in Storybook: the Header and Button stories on the left and the Page story at the Small mobile viewport on the right, at full size on the canvas, a note on the Header story, a comment pin on the Header's Sign up button, the thread sidebar on the right listing the collection's threads by story, and Design review in Storybook's sidebar with its 2 open threads." width="800">
</picture>

## A short walkthrough

1. **Ask your agent to build a collection.** With the agent connected (see [Connect a coding agent](#connect-a-coding-agent)), ask something like "put the Header, Button and Page stories in a collection called Design review, and note what to look at". It finds the stories, creates the collection and gives you its link. The collection also appears in Storybook's sidebar under **Collections**.

   You can build one by hand too: **Collections** in Storybook's toolbar → **New collection…**, then drag stories from the sidebar onto the canvas, or choose **Add stories…** from the collection menu (click the collection's name).

2. **Arrange the stories.** Every story is shown at full size on a canvas you pan and zoom. **Arrange** in the collection toolbar lays them all out once, in the order they read on the canvas: **Grid** (wrapping rows), **Rows** (one story per row) or **Columns** (side by side). Then drag any story by its title bar to where you want it; it snaps to the stories around it.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/arrange-menu-dark.png">
     <img src="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/arrange-menu.png" alt="The Arrange menu open in the collection toolbar: Grid (wrapping rows), Rows (one per row) and Columns (side by side)." width="600">
   </picture>

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/canvas-dark.png">
     <img src="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/canvas.png" alt="The Button story being dragged by its title bar on the canvas: it has snapped into line with the Header story above it, and guide lines run along their shared left and right edges and centres." width="800">
   </picture>

3. **Interact with a story.** Visible stories become interactive when the canvas settles, without a **Live** click. While they load or while you pan or zoom, the canvas keeps the verified preview or last painted content where available.

4. **Comment.** Turn on **Comments** (or press <kbd>C</kbd>) to see pins and start a thread. Turn it off to interact with the story again. See [Comments and threads](#comments-and-threads).

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/commenting-dark.png">
     <img src="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/commenting.png" alt="Comment mode: a new pin on the Page story's heading, and the new-thread box beside it reads “Shorter heading? It wraps on phones.”." width="800">
   </picture>

5. **Ask the agent to work through your comments**, for example "fix the open threads on the design-review collection". It lists the threads waiting on it, finds each element in the code, makes the change, replies to say what it changed and resolves the thread. Its replies appear in the open collection at once, and live stories re-render with the change.

6. **Follow the conversation in the thread sidebar.** With **Comments** on, the sidebar shows every thread, grouped by story. Threads waiting on you are marked: **Agent replied** when the agent answered you, **Agent asked** when the agent started the thread and you haven't answered yet. Click one to read and answer it: the canvas centres its pin and the element it is on, or fits the whole story if the thread is about the story.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/thread-dark.png">
     <img src="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/thread.png" alt="The thread about the Header's Sign up button, open beside its pin on the canvas: the user's question, the agent's reply explaining what it changed, a reply box and Resolve. The same thread is expanded in the thread sidebar on the right." width="800">
   </picture>

## Requirements

- **Storybook 11** (`storybook` `^11.0.0`; built and tested against 11.0.1).
- **React with Vite** (`@storybook/react-vite`). Other frameworks and builders are untested.
- **The dev server** (`storybook dev`) to create and change collections. Collections are stored and served by the dev server. A static build (`storybook build`) includes them read-only (see [Collections in a deployed Storybook](#collections-in-a-deployed-storybook)) and has no MCP endpoint.
- **Node 22.12 or later** (required by Storybook 11).
- Any browser Storybook 11 supports.

## Install

```sh
npm install -D storybook-addon-colab
# or
pnpm add -D storybook-addon-colab
# or
yarn add -D storybook-addon-colab
```

Then register it in `.storybook/main.ts`:

```ts
import { defineMain } from '@storybook/react-vite/node';

export default defineMain({
  framework: '@storybook/react-vite',
  stories: ['../src/**/*.stories.@(js|jsx|ts|tsx)'],
  addons: ['storybook-addon-colab'],
});
```

To try unreleased changes, build it from source and install it from the local folder:

```sh
git clone https://github.com/winkerVSbecks/addon-colab
cd addon-colab
pnpm install
pnpm build

# in your Storybook project
pnpm add -D /path/to/addon-colab
```

### Options

Collection files live in `<config dir>/collections`, usually `.storybook/collections/`. To keep them elsewhere, pass `collectionDir`; a relative path resolves against the directory you run Storybook from:

```ts
addons: [{ name: 'storybook-addon-colab', options: { collectionDir: 'design/collections' } }],
```

The folder is created when the dev server starts. You don't need to add it to `stories`: the addon does that itself.

To send comment threads to a coding agent from the page, list agents in `agents`: see [Have Storybook run the agent](#have-storybook-run-the-agent).

In development, nested canvas previews share same-origin WebSockets to keep large collections within the browser's connection budget. If your Vite plugin sends messages to individual HMR clients, or your nested previews use a different connection policy from the outer preview, set CoLab's `sharePreviewSockets: false` option to give each preview its own connection.

### Collections in a deployed Storybook

A static build (`storybook build`, and so a Storybook published to Chromatic or any static host) includes your collections, read-only. The addon reads the collection files when the Storybook is built and bundles them in, so they appear under **Collections** in the sidebar as they were at build time.

In a deployed Storybook you can pan and zoom a collection, see its stories at their viewports, open a story, and read its threads. Nothing can be changed there: there is no collection server to save to, so moving, resizing, Arrange, viewport menus, renaming, removing or adding stories, the collection menu (new, rename, delete) and starting, answering, resolving or reopening threads are not shown, and the page's toolbar says **Read-only**. The MCP endpoint is not part of a static build either.

> [!WARNING]
> **Comment threads are published too.** A deployed Storybook (`storybook build`, Chromatic, or any static host) includes every collection's comment threads, with their replies, authors and images. Anyone who can see that Storybook can read the comments and open the images. If your threads shouldn't be seen by everyone who can open the deployed Storybook, turn publishing off with `publishCollections: false` (below).

- The **Collections** section is at the top of the sidebar, as on the dev server, even when your project sets its own `storySorts`; your sort still orders everything after it.
- Files that aren't valid collections are left out of the build, with a warning in the build log.
- Collection pages have Chromatic snapshots turned off (`chromatic: { disableSnapshot: true }`): they show other stories, which Chromatic snapshots already.
- To leave collections out of static builds, set `publishCollections` to `false`. The dev server is not affected.

```ts
addons: [{ name: 'storybook-addon-colab', options: { publishCollections: false } }],
```

### Upgrading from 0.1.0

0.2.0 breaks with 0.1.0, with no aliases for the old names; the [CHANGELOG](CHANGELOG.md) has the details.

- **What 0.1.0 called a canvas is now a collection.** The 0.1.0 board (free-size frames on one zoomable surface, and drawing) is gone. A collection shows its stories at full size on a canvas.
- **Move the folder:** collections live in `.storybook/collections/` (`git mv .storybook/canvases .storybook/collections`). The addon option `canvasDir` is now `collectionDir`.
- **Recreate your files.** This version reads collection files with `schemaVersion: 3` only. Older files are listed as broken collections, with an error saying an older version wrote them, and are never upgraded, overwritten or deleted.
- **Reconnect your agent.** The tools `list_canvases`, `get_canvas`, `create_canvas` and `update_canvas` are now `list_collections`, `get_collection`, `create_collection` and `update_collection`, and every tool takes `collectionId`. A thread on the whole collection is `{ "type": "collection" }`.
- **New URLs:** `?path=/story/colab-collection-<id>--collection` (was `colab-canvas-<id>--canvas`). The toolbar menu is **Collections**, and **Add to collection** replaces **Add to canvas**.
- **No Chrome 157 requirement:** any browser Storybook 11 supports works.

## Using a collection

- **Collections** in Storybook's toolbar lists your collections and creates, renames and deletes them. Each collection is also a sidebar entry under **Collections**; its URL stays the same when you rename it. On a collection page Storybook's toolbar is hidden: the collection toolbar replaces it.
- **In Storybook's sidebar**, the **Collections** row has the Category icon and each collection has the Grid icon (the same icons as in the addon's menus), in the tree and in search results. A collection with open threads shows how many after its name (99+ above 99); one with none shows no number. The number updates as threads are opened and resolved, without a reload, and screen readers hear it with the name ("Design review, 2 open threads"). Search results show the icon but not the number.

  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/sidebar-dark.png">
    <img src="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/sidebar.png" alt="Storybook's sidebar: the Collections row with the Category icon, and under it the Design review collection with the Grid icon and the number 2 for its two open threads." width="300">
  </picture>

- The **collection toolbar** shows the collection's name, its description (an agent can set one; hover to read all of it) and how many stories it has. On the right are **Section**, **Arrange**, a divider, then **Comments** with the open thread count. In a narrow toolbar the buttons show only their icons; their tooltips name them.
- **The collection menu.** Click the collection's name to open it: **Add stories…**, **Rename…**, **Delete…**, the other collections to switch to, and **New collection…**. **Add stories…** opens a search over your project's stories; the ones you check go to the end of the collection.

  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/collection-menu-dark.png">
    <img src="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/collection-menu.png" alt="The collection menu open from the collection's name, Design review: Add stories, Rename, Delete, the Design review collection checked, and New collection." width="600">
  </picture>

- **Adding stories.** Drag a story from Storybook's sidebar and drop it on the canvas where it should go. **Add stories…** in the collection menu adds several at the end. **Add to collection** in Storybook's toolbar (shown while a story is open) adds that story to the end of a collection you pick. Its **New collection…** creates a collection with the story already in it, so the first story needs no collection made beforehand. A story can be in a collection more than once, for example at two viewports.
- **Each story's header** shows its title, open thread count, temporary width, **Live** or **Pause**, and the **…** menu. The viewport menu appears on hover, selection or keyboard focus. The move handle appears on keyboard focus.
- **Rename a story on the canvas** with **… → Rename**. Type over the selected name and press <kbd>Enter</kbd> or click away to save. Press <kbd>Esc</kbd> to cancel. Clear the field to restore the original label. Each copy can have a different name, up to 200 characters. Comments use the name too, and agents see it as `canvasName`. The tooltip still shows the original Storybook path.
- **Remove a story** from the collection with **… → Delete**. You have 10 seconds to **Undo**.
- **Select a story** by clicking its title or paused preview, or pressing <kbd>Enter</kbd> on the title. Hold <kbd>Shift</kbd> and click to toggle individual stories. Drag on the empty canvas to select intersecting stories, holding <kbd>Shift</kbd> to extend the selection. The last selected story gets a shareable `&frame=<item id>` in the URL. <kbd>Delete</kbd> or <kbd>Backspace</kbd> removes a single selected story. Press <kbd>Esc</kbd> or click the empty canvas to clear the selection.
- **Open a story** in Storybook by double-clicking its title or with **… → Open story**. Storybook's toolbar then shows **Back to <collection>**, which returns to the canvas with that story selected.
- **Order.** A collection's stories have an order: at first, the order they were added in. The canvas lays out stories you haven't placed in that order. **Arrange** lays every story out in its current reading order on the canvas (top to bottom, then left to right) and saves that as the new order, so tabbing through the stories and grouping threads by story follow it. An agent can change the order too (`reorder_stories`).
- **Notes.** A story can have a short note (what to look at), shown under its header. Notes are set by an agent (`set_story_note`) or in the file; the page doesn't edit them yet.
- **Auto, Pause and Live.** Visible stories become interactive as they finish loading on the settled canvas. Auto does not run authored Storybook play functions, but real pointer and keyboard input and hot updates work. **Pause** freezes the story and disables input and hot updates. **Live** explicitly resumes playback and runs the story’s authored play function. A deliberate **Pause** or **Live** choice is held in this browser tab, including after reload.
- **Loading.** Each story renders in its own iframe, like on its own Storybook page. Stories in view load first, one at a time. Once the canvas is still, stories up to one screen out of view load too, so they are ready when you pan or zoom to them. Loaded stories stay loaded for up to three screens in every direction (beyond one and a half screens, only the last twelve to leave); stories further away are unloaded and keep their size.
- **Zoom.** The canvas has its own zoom (see [The canvas](#the-canvas)). Storybook's zoom is set to 100% when a collection opens and stays there, so there is only one zoom. Pins and highlights stay on their elements at any zoom, and the thread sidebar keeps its size.
- A story whose file was deleted or renamed shows **This story no longer exists** with a **Remove** button, and comes back by itself when the file returns. A story that fails to load shows the error and a **Retry** button.
- Everything you change is saved to the collection file at once. A change made elsewhere (another tab, the agent, a hand edit) shows up in an open collection without a reload, and without reloading the stories that didn't change.
- Storybook 11 marks a collection you have edited as new or modified in the sidebar, the same as a story file you changed, because each collection is a file in your repository.

### Composed Storybooks

Configure Storybook’s standard `refs` on the host. Drag story rows from the host and its refs onto the same collection, or use **Add to collection**. CoLab saves each composed story as, for example, `{ "id": "item-1", "refId": "ocean", "storyId": "counter--primary" }`. Local items omit `refId`. Keep ref keys stable across environments. An unavailable ref or story shows an error in its own frame.

Composed stories run live in their own previews. CoLab follows the height reported by Storybook’s embedded preview. If the preview sends no resize messages or misses a change such as padding alone, the frame keeps its last height or the initial estimate. Drag the bottom edge to save a fixed height. Double-click it to resume automatic sizing. Pause, element inspection, comments, and host story globals are unavailable on composed frames. The other Storybooks must allow embedding and expose their indexes to the host.

To try this in the addon checkout, run `pnpm install --frozen-lockfile`, `pnpm build`, then `node scripts/composition-demo.mjs`. Open the printed collection URL. Expand **Counter** in the host, Ocean, and Forest and drag each **Primary** onto the canvas. Click each counter to expand and collapse its details, then reload. The collection persists and the counters restart.

For an automated check, run `node scripts/check-composition.mjs` in another terminal with an empty demo collection. It uses Chrome (set `CHROME` for a different executable), leaves the three stories saved, and writes `output/playwright/composition.png`. The demo uses ports 6430–6432 and stores its files in `.sb-composition-6430/`. Set `COLAB_PORT` in both terminals for a fresh directory and three different consecutive ports.

### Viewports

By default a story is 480 pixels wide and as tall as it renders. You can render stories at a viewport instead:

- **One story:** the viewport menu in its header sets that story apart, ahead of the collection's viewport. While a story has its own choice, the menu's button is in the accent colour and the menu says so; **Use collection viewport** removes the choice (**Use story's viewport** when its story file sets one, which then applies). When the story itself is narrower than 400 pixels the button shows only its icon, so the title keeps room. This goes by the story's width, not the size it is drawn at: a Tablet story still shows its viewport's name when the canvas is zoomed out. Choosing here also resets that story's temporary width.
- **Every story:** **Apply to all stories** in any story's viewport menu gives every story the viewport that story renders at. It saves it as the collection's viewport and clears each story's own choice in this collection (set in its header, or by an agent), in the same save. Only stories that set a viewport in their story file keep it; the menu says how many. It is disabled while every story already renders at that viewport. **Apply Auto to all stories** does the same with no collection viewport (**Auto**, 480 pixels wide); it is shown only while that story isn't at Auto. Both also reset any temporary widths (see [The canvas](#the-canvas)); **Reset temporary widths**, in the same menu while a story has one, resets them without saving anything.

A story's viewport menu is how a viewport is saved in the collection file, for everyone who opens it. A story's width handle only tries a width in your browser tab.

The menu lists your project's Storybook viewports (the toolbar's list: `parameters.viewport.options`, or Storybook's defaults when you haven't set any) and takes a **custom width** from 40 to 4000 pixels. Viewports without a pixel width, such as `100%`, aren't offered.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/viewport-menu-dark.png">
  <img src="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/viewport-menu.png" alt="A story's viewport menu open in its header: Use collection viewport, Storybook's default viewports (Small mobile, Large mobile, Tablet, Desktop) with their sizes, a field for a custom width, and Apply to all stories." width="600">
</picture>

Which viewport a story renders at, first match wins:

1. A temporary width from the story's width handle (in your browser tab only, never saved).
2. The viewport chosen for that story in the collection.
3. The story's own viewport, when it sets one (`globals: { viewport: { value: 'mobile1' } }` on the story or its meta, or the project's `initialGlobals`). A rotated viewport reads, for example, "Small mobile (rotated)".
4. The collection-wide viewport.
5. The default width, 480 pixels.

A choice that names a viewport no longer in your project's list is skipped, and the next rule applies.

A viewport sets the story's width; its height is the story's own unless you set one on the canvas (see [The canvas](#the-canvas)).

The story is loaded with Storybook's `viewport` global set to the chosen viewport, so the story's own tooling sees it too. Storybook's own rule still applies inside the story: a story that sets its own viewport keeps reading its own value from `globals.viewport`, even when a collection choice for that story changes its width.

### The canvas

Every collection shows its stories at full size on a surface you can pan and zoom. At 100% zoom a story is the same size as on its own page, pixel for pixel. Each story sits where you put it; stories you haven't placed are laid out in the collection's arrangement, in list order, below the ones you have.

- **Arrange** in the collection toolbar lays every story out once, in the order they read on the canvas now (top to bottom, then left to right): **Grid** (rows of up to four that wrap), **Rows** (one story per row, left edges aligned) or **Columns** (side by side, tops aligned). It saves that reading order as the collection's order, saves the arrangement and clears every story's position in one save, then zooms to fit; arranging again changes nothing. It is an action, not a mode: drag any story anywhere afterwards. On a canvas with sections it can arrange [the sections](#sections) instead.
- **Pan** with the wheel or a trackpad, or hold <kbd>Space</kbd> or the middle mouse button and drag across the canvas, including stories. Use <kbd>H</kbd> for the hand tool and <kbd>V</kbd> to return to selection. With the canvas focused, the arrow keys pan too.
- **Zoom** with a pinch, <kbd>⌘</kbd>/<kbd>Ctrl</kbd>+wheel (around the pointer), or the bar at the bottom of the canvas, in the middle: zoom out, the zoom level (click for 100%), zoom in, and zoom to fit every story. It goes from 2% to 400%. <kbd>Tab</kbd> reaches the bar after the last story. Keys, with the canvas focused: <kbd>+</kbd> and <kbd>-</kbd>, <kbd>0</kbd> for 100%, <kbd>Shift</kbd>+<kbd>1</kbd> to fit. Zoom only scales the picture: each story keeps rendering at its own width.
- **Background.** The paintbrush button at the end of the bar opens **Canvas background**: **Show dots** turns the dot grid on or off, and **Background** sets the colour behind the stories: **Theme** (Storybook's theme, the default), **White**, **Light grey**, **Dark grey** or **Black**. On a fixed colour, story titles and the bar use the light or dark theme that reads on it. It is your own setting, kept in this browser for every collection; it is never saved in the collection file.
- **Move a story** by dragging its title bar (hold <kbd>Shift</kbd>, before or during the drag, to move it only across or only up and down, whichever way you drag further), or focus its grip and press the arrow keys (10 pixels; 50 with <kbd>Shift</kbd>). The new position is read out. Drop a story from Storybook's sidebar where you want it on the canvas.
- **Snapping.** While you drag a story, it snaps to the edges and centres of the stories around it when it comes within 8 screen pixels (at any zoom), and guide lines show what it lines up with. Hold <kbd>Alt</kbd>/<kbd>⌥</kbd>, before or during the drag, to place it freely. Arrow-key moves don't snap.
- **Try a story at another width** with the handle on its right edge. Drag it, or focus it and press <kbd>←</kbd>/<kbd>→</kbd> (10 pixels; 50 with <kbd>Shift</kbd>) or <kbd>Page Up</kbd>/<kbd>Page Down</kbd> for the next larger or smaller viewport. The story really re-lays out at that width (it isn't scaled). While you drag, the width snaps to one of your viewports or to the left or right edge of another story, whichever is nearer (within 8 screen pixels); the width shows, with the viewport's name or a guide line on the shared edge. Hold <kbd>Alt</kbd>/<kbd>⌥</kbd> to drag without snapping, and press <kbd>Esc</kbd> to cancel the drag. Keyboard steps don't snap to edges. The story doesn't move while you resize it.
  The width is **temporary**: it is only in your browser tab and is never saved, so other people, other tabs and agents don't see it. While a story has one, its title bar shows the width (and the viewport's name when the width is one of your viewports and the story is at least 560 pixels wide) with a reset button that puts it back at its saved viewport; **Reset temporary widths** in any story's viewport menu resets every story. A reload or a new tab starts without any (unlike the pan and zoom, which the tab remembers), so a temporary width never hides a viewport saved meanwhile. To keep a width, choose it in the story's viewport menu: that saves it and clears the temporary width. A viewport saved anywhere else clears it the same way, so the saved choice always shows: by an agent (`set_story_viewport` clears that story's, `update_collection { viewport }` every story's) or in another tab.
  A temporary width changes only the frame's width: inside the story, Storybook's `viewport` global stays the saved viewport, so a story that reads that global (rather than a media query or its own width) still sees the saved one.
- **Set a story's height** with the handle on its bottom edge. Drag it, or focus it and press <kbd>↓</kbd>/<kbd>↑</kbd> (10 pixels; 50 with <kbd>Shift</kbd>). The story scrolls inside that height. While you drag, the bottom edge snaps to the top or bottom edge of another story, with a guide line, and the height snaps to the story's own height, labelled **Fit**, whichever is nearer (within 8 screen pixels). Hold <kbd>Alt</kbd>/<kbd>⌥</kbd> to drag without snapping, and press <kbd>Esc</kbd> to cancel. Unlike a width, the height is **saved** in the collection file, for everyone. Release at **Fit**, double-click the handle or press <kbd>Home</kbd> on it to remove it, so the story is as tall as it renders again. The **corner** handle at the bottom right sets both at once: a temporary width and a saved height.
- <kbd>Tab</kbd> goes through the stories in reading order (top to bottom, then left to right), and the canvas pans to whatever gets focus.
- **Comments.** Pins stay on their elements at any pan and zoom. Opening a thread centres its pin together with its element, at 100% zoom or closer; a thread on a whole story fits the story (see [The thread sidebar](#the-thread-sidebar)). In comment mode the wheel scrolls a scrollable box inside a story before it pans the canvas.
- **Undo and redo** layout changes with <kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd> and <kbd>Shift</kbd>+<kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd> (or <kbd>Ctrl</kbd>+<kbd>Y</kbd>): moving a story (quick arrow-key steps undo together), a temporary width, a height (the bottom edge, or its keys), a corner drag (its width and height in one step), a viewport chosen in a menu (**Apply to all stories** too, with the temporary widths it cleared and the stories it moved out of each other's way, in one step), **Arrange** (every story goes back where it was) and removing a story. A message says what was undone. Undo covers the changes you made on this page since it loaded; it puts back only what that change changed, so edits made meanwhile by an agent or in another tab stay. It doesn't apply while you type in a field, which has its own undo.
- **What is saved.** Positions are saved in the collection file when you move or drop a story; the first move also saves every other story where it is shown, so nothing jumps. **Arrange** saves the reading order and the arrangement and clears the positions. A story's height is saved when you release its height or corner handle (or stop pressing keys on it). Opening a collection, panning, zooming and the width handle write nothing. The pan and zoom are remembered for the browser tab (temporary widths are not: a reload clears them); the first time, the canvas zooms to fit, never past 100%.

### Sections

A section is a named group of stories on the canvas, such as "All the loading states": a box around the stories with the name above it.

- **Make one.** Select the stories (drag across them on the empty canvas, or <kbd>Shift</kbd>-click their titles), then press <kbd>Shift</kbd>+<kbd>S</kbd> or choose **Section** > **New section** in the collection toolbar, and type its name. The stories stay where they are if the box would hold nothing else; otherwise they move together below the other stories.
- **Add or take out stories.** Drag a story into the box, or drop one there from Storybook's sidebar. Drag it clear of the box to take it out; while it still touches the box, it stays in the section and the box grows to fit. **Section** > **Move to …** and **Take out of section** do the same for the selected stories. A story is in one section at most.
- **Move, select, rename.** Drag the name to move every story in the section, or focus it and press the arrow keys. Click it to select the stories. <kbd>Shift</kbd>-click more names to select several sections: dragging one of the names, or its arrow keys, then moves them all, with any selected story that is in no section. Double-click it, or press <kbd>Enter</kbd> or <kbd>F2</kbd> on it, to rename the section.
- **Remove a section** with the button next to its name. Its stories stay where they are. A section also goes when its last story does.

The box always fits its stories, so it has no size of its own to set. **Arrange** has two parts on a canvas with sections. **Sections** puts whole sections in a grid, one per row or side by side, with the stories in no section among them, and leaves the stories inside each section as they are. **Stories in each section** lays out the stories inside every section and moves a neighbour only when a section grows into it. Both save the stories' new positions; neither changes the collection's order. Undo and redo cover sections too. An agent can make them with `set_section`, or by giving stories a `section` name as it adds them.

## Comments and threads

A thread is a conversation pinned to one of three places:

- **An element inside a story**: a button, a heading, a row. Its pin sits at the element's top-right corner and follows it as the story re-renders.
- **A whole story**: its pin sits where you clicked, or at the story's top-left corner.
- **The collection as a whole**: no pin; it is listed under **Whole collection** in the sidebar. Agents start these (`start_thread` with `{ type: "collection" }`).

### Adding a comment

1. Pins are hidden by default. Turn on **Comments** or press <kbd>C</kbd> to see pins, pick a point or element and read threads at their pins or in the sidebar. To see pins and go on using the stories, press [<kbd>Shift</kbd>+<kbd>C</kbd>](#pins-while-you-use-a-story). Press <kbd>I</kbd> on a story title to inspect just that story. Press <kbd>Esc</kbd> after closing the composer to exit inspection.
2. Point at what you want to comment on. The highlight shows what a click would pick, with a label such as `button “Sign up”`. Interactive elements win over what is inside them: pointing at a button's icon picks the button. Hold <kbd>Alt</kbd>/<kbd>⌥</kbd> to pick the exact element under the pointer instead.
3. Click. A new pin marks the spot and a box opens beside it. Write your comment and press **Comment** or <kbd>Enter</kbd> to send. Use <kbd>Shift</kbd>+<kbd>Enter</kbd> for a newline. **Cancel** throws the draft away.

   You can pan and zoom while the composer is open. Clicking outside dismisses an empty draft, including a draft containing only spaces. A draft with text stays available at its pin until you post or cancel it.

   A comment or reply can be up to 10,000 characters (about 1,500 words). From 9,000 characters the box counts them; past 10,000 it says how many characters are over, and **Comment**, **Reply** and <kbd>Enter</kbd> do nothing until the text is shorter, so nothing you typed is lost. Split a long comment into a comment and replies.

4. To comment on a whole story, click its empty area, or press <kbd>Tab</kbd> until the story is focused and press <kbd>Enter</kbd> or <kbd>Space</kbd>.

Press <kbd>C</kbd>, or <kbd>Esc</kbd> once no thread is open, to turn Comments off. Pins and the sidebar hide, and the same live story gets pointer and keyboard input again. Unsent drafts are still there when you turn Comments back on.

### Code and quotes in comments

Put `code` between backticks, or a block of code between two lines of three backticks. Start a line with `> ` to quote. Your agent's messages are shown the same way. Other Markdown is shown as you typed it.

### Images in comments

Show what you mean: a mockup, a screenshot, a sketch. In the box for a comment or a reply, on a collection page or a story's own page, press the image button, paste, or drop files on the box. A message takes up to four PNG, JPEG, GIF or WebP images, with or without words. Click an image in a thread to open it full size.

Your agent gets the images when it reads the thread ([`list_threads`](#tools)), along with the paths of the files. Your agent can add images too: ask it what something looks like in production, and it can reply with a screenshot. It attaches files that are on the computer Storybook runs on, in the project folder or the temp folder, so an agent on another computer can't. Its images are saved as they are, and one over 3.5 MB is refused.

- Images are saved as files beside the collection, in `<collectionDir>/images/<collection id>/`. **Commit that folder with the collection**; when you copy a collection file by hand, copy its folder too.
- An image over 2000 pixels on a side or 3.5 MB is scaled down before it is saved. A larger GIF or WebP becomes a still image. Photos (JPEG) are saved again without their metadata, such as where they were taken; other files that fit are saved as they are.
- An image no comment uses any more is deleted about a day later, the next time a comment with an image is saved in that collection.
- Storybooks you deploy include the images of published collections; see the warning in [Collections in a deployed Storybook](#collections-in-a-deployed-storybook).

### Pins while you use a story

Press <kbd>Shift</kbd>+<kbd>C</kbd> to show pins without turning Comments on. Stories stay clickable, except under a pin itself, and clicking a pin opens its thread. These pins stay when you turn Comments on and off again.

Press <kbd>Shift</kbd>+<kbd>C</kbd> again to hide them, in or out of Comments. That also stops picking, and leaves the sidebar, the open thread and anything you were writing as they are. With pins hidden, a thread opens in the sidebar and the canvas goes to its story. Turning Comments on brings pins back, and so does opening a thread while the sidebar is closed. The choice lasts until you reload the page.

### The thread sidebar

**Comments** in the collection toolbar shows pins and turns on comment mode, or turns both off. A collection page opens with Comments off. The sidebar shows with it, until you close it.

**Comments without the sidebar.** The sidebar button next to **Comments** closes the sidebar and leaves pins, comment mode and the open thread as they are. Press it again to bring it back; with Comments off, it turns Comments on too. Your choice is remembered in this browser for every collection. It is not saved in the collection file, so teammates keep their own.

With the sidebar closed, everything about a thread is at its pin: read it, reply, resolve it, and **Re-pin** it if its element is gone. <kbd>J</kbd> and <kbd>K</kbd> go between the open threads that have pins. Threads on the whole collection or on a removed story have no pin, so they are only in the sidebar. A link to one shows the sidebar while that thread is open.

The sidebar lists threads grouped by **Whole collection**, then each story in collection order, then **Removed stories**, with open threads first. Filters: **Open**, **Waiting on me** (the agent spoke last: marked **Agent replied**, or **Agent asked** on a thread the agent started), **Resolved** and **All**, each with its count.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/threads-dark.png">
  <img src="https://raw.githubusercontent.com/winkerVSbecks/addon-colab/main/assets/screenshots/threads.png" alt="The thread sidebar: the Open filter selected, the thread on the Header's Sign up button marked Agent replied, and the agent's question on the Button story marked Agent asked." width="600">
</picture>

Open a pin to read the full conversation. Scroll the messages in the pin when the discussion is long. The box opens beside the element the thread is about, or below or above it, so you can see both. If the element fills the canvas, the box goes where it covers the least text and controls. Drag its header to move it. It stays where you put it while you pan and zoom, until you close the thread or double-click the header. The sidebar lists threads and lets you jump to a pin. Use **Reply** or <kbd>Enter</kbd> to send a reply. <kbd>Esc</kbd> in the reply box goes back to the conversation and keeps what you wrote; press it again to close the thread. Press <kbd>R</kbd> with focus on a pin, discussion or log row to resolve the thread, or use **Resolve** in the discussion. Use **Reopen** to bring back a resolved thread. Opening a thread, from the list or with <kbd>J</kbd>/<kbd>K</kbd>, pans and zooms the canvas to centre its pin together with its element beside the sidebar (at 100% zoom or closer, and loading the story if needed), scrolls the element into view inside the story, and marks its pin with a ring. If the element can't be found, it fits the story instead. A thread on a whole story fits the story; a thread on the collection or on a removed story leaves the canvas where it is.

#### Edit or delete a comment

Open a thread and point at a message you wrote to get **Edit** and **Delete**. They are in the sidebar, in the box at the pin and in the [Comments tab on a story page](#comments-on-a-story-page). While editing, <kbd>Enter</kbd> saves and <kbd>Esc</kbd> gives up. A message you changed says "(edited)".

Deleting a reply leaves the rest of the thread. Deleting the first comment deletes the whole thread, so CoLab asks first and says how many replies go with it. It can't be undone, except from your version control if the collection file is committed.

You can't change or delete the agent's messages. CoLab doesn't know people apart: everything people write shows as **You**, so a teammate working on the same collection file can edit your comments too. A published Storybook is read-only.

#### Link to a comment, a frame or a section

**Copy link** (the chain icon) copies a link to:

- a comment: at the top of an open thread, at its pin or in the sidebar;
- a frame: in the story's title bar;
- a section: next to its name, when you point at it.

Paste the link in a comment. It shows as the start of the linked comment, or the name of the story or section, and clicking it goes there without reloading Storybook. If what it points to is gone, the link is crossed out. Links to a story or a docs page of the same Storybook work the same way. Links to other sites open in a new tab.

A link is a normal Storybook URL, so you can also share it in a chat or a pull request:

```
http://localhost:6006/?path=/story/colab-collection-design-review--collection&thread=thread-login01
```

`thread` takes a thread's id, `frame` an item's and `section` a section's. In a comment, a link to any local Storybook (`localhost`) opens in the one you are reading it in, so links still work for a teammate on another port and in a published Storybook. Outside comments, share the URL of a Storybook others can reach.

### Keyboard shortcuts

Press <kbd>⌥</kbd>/<kbd>Alt</kbd>+<kbd>.</kbd> to hide Storybook's toolbar, sidebar, and addon panel. Press it again to restore their prior visibility and sizes. On collection pages it also hides the collection toolbar, floating zoom controls, and comment sidebar, leaving the canvas and its story state intact.

On a collection page, and on a story page where the table says so:

| Keys                                                                                     | Where                                                                 | What                                                                             |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| <kbd>C</kbd>                                                                             | the collection page, or a live story with focus                       | Turn Comments (pins and comment mode) on or off                                  |
| <kbd>Shift</kbd>+<kbd>C</kbd>                                                            | the collection page, or a live story with focus, not while typing     | Show or hide pins; the story stays clickable                                     |
| <kbd>Esc</kbd>                                                                           | a reply box                                                           | Back to the conversation, keeping the text                                       |
| <kbd>Esc</kbd>                                                                           | the collection page                                                   | Close the open thread or the new-thread box, then turn Comments off              |
| <kbd>Enter</kbd> / <kbd>Space</kbd>                                                      | a focused story, in comment mode                                      | Start a thread on the whole story                                                |
| Hold <kbd>Alt</kbd>/<kbd>⌥</kbd>                                                         | comment mode, or picking on a story page                              | Pick the exact element under the pointer                                         |
| <kbd>Enter</kbd>                                                                         | in a comment or reply box                                             | Send it                                                                          |
| <kbd>Shift</kbd>+<kbd>Enter</kbd>                                                        | in a comment or reply box                                             | Insert a newline                                                                 |
| <kbd>R</kbd>                                                                             | a focused pin, discussion or log row                                  | Resolve the open thread                                                          |
| <kbd>C</kbd>                                                                             | a story page, in the dev server, not while typing                     | Start or stop picking an element to comment on                                   |
| <kbd>Esc</kbd>                                                                           | a story page, while picking                                           | Stop picking                                                                     |
| <kbd>Enter</kbd> / <kbd>Space</kbd>                                                      | the **Comment on …** button over a story, while picking               | Start a thread on the whole story                                                |
| <kbd>Esc</kbd>                                                                           | the Comments tab's list                                               | Close the open thread                                                            |
| Arrow keys, <kbd>Enter</kbd>                                                             | the grip of an open thread's box                                      | Move the box (<kbd>Shift</kbd> for larger steps); put it back beside its element |
| <kbd>J</kbd> / <kbd>K</kbd>                                                              | the collection page, not while typing                                 | Next / previous open thread (with a pin, if the sidebar is closed)               |
| <kbd>↑</kbd> / <kbd>↓</kbd>                                                              | the sidebar's list                                                    | Move between threads                                                             |
| <kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd>                                                | the collection page, not while typing                                 | Undo the last layout change or removal                                           |
| <kbd>Shift</kbd>+<kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd>, <kbd>Ctrl</kbd>+<kbd>Y</kbd> | the collection page, not while typing                                 | Redo                                                                             |
| Arrow keys                                                                               | a story's grip                                                        | Move the story (<kbd>Shift</kbd> for larger steps)                               |
| Hold <kbd>Alt</kbd>/<kbd>⌥</kbd>                                                         | while dragging a story or a resize handle                             | Turn snapping off                                                                |
| <kbd>Shift</kbd>+<kbd>S</kbd>                                                            | the collection page, with stories selected                            | Put the selected stories in a new section                                        |
| Arrow keys, <kbd>Enter</kbd> or <kbd>F2</kbd>                                            | a section's name                                                      | Move the selected sections (<kbd>Shift</kbd> for larger steps); rename it        |
| Hold <kbd>Shift</kbd>                                                                    | while dragging a story                                                | Move it only horizontally or only vertically                                     |
| Arrow keys, <kbd>Page Up</kbd> / <kbd>Page Down</kbd>                                    | a story's width handle                                                | Try another width; jump to the next or previous viewport (not saved)             |
| <kbd>↓</kbd> / <kbd>↑</kbd>, <kbd>Home</kbd>                                             | a story's height handle                                               | Set its height (saved); back to the story's own height                           |
| <kbd>+</kbd> / <kbd>-</kbd>, <kbd>0</kbd>, <kbd>Shift</kbd>+<kbd>1</kbd>                 | the focused canvas                                                    | Zoom in or out, 100%, zoom to fit                                                |
| Arrow keys                                                                               | the focused canvas                                                    | Pan                                                                              |
| Hold <kbd>Space</kbd> and drag                                                           | the canvas                                                            | Pan, over stories too                                                            |
| <kbd>↓</kbd>, <kbd>Enter</kbd> or <kbd>Space</kbd>                                       | the collection's name, Section, Arrange or the viewport menu's button | Open the menu                                                                    |
| Arrow keys, <kbd>Home</kbd>, <kbd>End</kbd>                                              | an open menu                                                          | Move between items; <kbd>Enter</kbd> chooses, <kbd>Esc</kbd> closes              |

Inside a live story you can type and use its controls. Space-drag and middle-drag still pan the canvas over the preview. Focus the collection to use its shortcuts.

### How comment pins find their element, and when they don't

Stories re-render, so a pin has to find its element again each time. A pin stays attached only when there is evidence that it is the same element: the same role and accessible name, or else the same tag and text, and, for elements that have look-alikes in the story, the same row or ancestor text. A stable `data-testid` or hand-written `id` also counts. Otherwise the pin detaches: it moves to its story's top-left corner and is drawn with a dashed outline. It usually re-attaches by itself when the element comes back. If it won't (the element changed for good, say its text), the thread's row in the sidebar says **Not found in its story**: expand it, choose **Re-pin** and click the element the comment is about now. <kbd>Esc</kbd> gives up.

**For reliable pins, give important elements a stable `data-testid` or `id`.**

A pin can attach to the wrong element when:

- Numbered repeated groups ("Passenger 1", "Passenger 2", "Passenger 3") are removed and added in the same render, so the count stays the same while the numbers move. When the count changes, pins on numbered groups detach rather than shift to the next group.
- A unique element is replaced by another with the same role and name elsewhere: the next tab's "Save", the next wizard step's "Next", another row's open-menu "Delete", or a dialog's "Close" after a banner's "Close" is dismissed. The pin follows it.
- Identical look-alikes have nothing to tell them apart, and one is removed while another is added in the same render.
- The pinned element goes away and a look-alike takes over its exact class.
- Another row's text becomes exactly the pinned row's text.
- The thread was saved before look-alike tracking existed: it is treated as unique.

A pin detaches (and usually re-attaches by itself) when:

- The element's text or accessible name changes and it has no test id or hand-written id. That includes an agent renaming it because a thread asked for it. There is no action to re-pin a thread; it still shows the original target.
- Text elsewhere in the pinned element's row or card changes for a while: a count, an expanded section, or the row's own open menu.

Also:

- A pin whose element is scrolled out of view inside the story (in a scrolling list, say) is dimmed on the edge of that list. Opening its thread scrolls the list to it.
- A thread an agent starts with only a CSS selector attaches when the selector matches exactly one element; the page then fills in the element's HTML, text, role and name in the file, so from then on it is matched like any other. When the selector matches several elements, the pin is put on none of them: it shows on its story and says how many elements the selector matches.
- The agent tools report what a collection page or story page last found for each element thread (`location.match`), but only after one of them has looked for the element since Storybook started, and only in the dev server's memory.

### Comments on a story page

You can also read, answer and start threads from a story's own page, outside any collection. Every thread is still saved in a collection, so it also shows on that collection's canvas, and an agent sees it like any other thread. Agents can do the same: `start_thread` with a story id in place of an item id, and `list_threads` with `storyId`.

**The Comments tab.** On a story page, the addon panel has a **Comments** tab, with the number of open threads about the story. It lists the threads from every collection that has any about this story, grouped by collection, each group with its open count and **Open in collection**. With a thread open, that button opens the thread on the collection's canvas. The rows work as in the thread sidebar: open a thread to read it, reply, **Resolve** or **Reopen**. <kbd>Esc</kbd> in the list closes the open thread. If the story has been taken out of a collection that still has threads about it, the group says so. If there are no threads, the tab names the collections the story is in, or says that a comment will go to the Inbox collection (on a story from a composed Storybook, that commenting is not available there). There is no Comments tab on docs pages or collection pages.

**Starting a comment.** Turn on picking in one of three ways: the **Comment** tool in Storybook's toolbar, <kbd>C</kbd>, or **New comment** in the Comments tab. Picking also opens the Comments tab. Then:

1. Point at an element in the story and click it. As on the canvas, the highlight shows what a click would pick, and <kbd>Alt</kbd>/<kbd>⌥</kbd> picks the exact element under the pointer. Click empty space for a comment on the whole story. From the keyboard, <kbd>Tab</kbd> to the **Comment on …** button over the story (it names the story) and press <kbd>Enter</kbd> or <kbd>Space</kbd> to comment on the whole story.
2. A box opens at the pin. It says where the comment will be saved (see below). Write the comment and press **Comment** or <kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Enter</kbd>.
3. The Comments tab says **Saved to** and the collection's name, with a button that opens the thread there. Picking turns off after each saved comment (on the canvas, comment mode stays on). The new thread is open in the list.

While picking, the story does not get presses or keys, and its marks are hidden. <kbd>Esc</kbd>, <kbd>C</kbd> or the Comment tool again stops picking. A draft with text stays with its story when you go to another story: the Comments tab shows **Unsent comment on …** with **Continue** and **Discard** when you come back. Drafts are kept in memory only, so a reload loses them without a warning, as on the canvas.

**Where a comment is saved.** A thread belongs to a collection that contains the story:

- **One collection:** the box says **Saves to** and the collection's name.
- **Several collections:** the box has a **Save to** menu. It starts on the first collection by name. Your choice is remembered for this browser tab and used for later comments on stories in that collection.
- **No collection:** the box says the comment goes to the **Inbox**. When you send it, the addon creates a collection with the id `inbox` (named Inbox) if there is none, adds the story to it and saves the thread there. It is an ordinary collection and shows in the sidebar. Cancelling creates nothing.

A collection that has threads about the story but no longer contains it is listed in the tab, but not offered for new comments. If a story is in a collection twice, a new thread goes to its first item.

If the dev server does not confirm a save in time, the box says so. The comment may still be saved: the box closes when it is. Until then its text cannot be changed; you can only cancel it.

**Marks.** While the Comments tab is the one showing, each open thread on an element has a numbered mark on that element in the story, drawn with Storybook's highlight API. The number matches the one beside the thread in the list. Threads on the same element share one mark. Click a mark to open its menu, then **Open thread** and its number to open the thread in the tab. Choosing a thread in the list scrolls the story to its mark.

A marked element does not get clicks while its mark is there; the mark takes them. To use the story, turn off **Show marks** in the Comments tab, or switch to another panel tab. Show marks is on again after a reload. With it off, choosing a thread does not scroll the story.

A thread whose element is not on the page is listed as **Not found on this page** and has no mark. See [How comment pins find their element](#how-comment-pins-find-their-element-and-when-they-dont): the story page uses the same rules as the canvas. A thread on an element on the story page has its pin on the same element on the canvas.

To put such a thread back on its element, expand it and choose **Re-pin**, then click the element the comment is about now. The thread keeps its text, replies and status; only what it points at changes. <kbd>Esc</kbd> gives up. The story page also tells the dev server whether each open thread's element is found, so an agent sees the thread as detached (`location.match` is `missing` or `ambiguous`) without a collection page being open.

**Between the canvas and the story page.** Both read the same collection files. A reply, resolve, reopen or new thread made on one shows on the other without a reload, also when the change comes from an agent or another tab.

**In a static build** (`storybook build`, Chromatic), the Comments tab shows the threads from the published collections, read-only. It says **Read-only**, and there is no Comment tool, no <kbd>C</kbd> shortcut, no New comment, and no reply box, Resolve or Reopen. With `publishCollections: false` there are no published collections, so the tab has no threads.

#### Known limits of story-page comments

- Starting and answering threads only works in the dev server. In a published Storybook the Comments tab is there, read-only (see above). There is no Comments tab on docs pages.
- Stories from a composed Storybook (refs) show no threads and cannot be commented on. Their Comments tab says so.
- An element can only be picked with the pointer. From the keyboard you can only comment on the whole story.
- Marks cannot be reached with <kbd>Tab</kbd>. Open threads from the list instead.
- A marked element does not take clicks while its mark shows (see Marks above).
- Elements in a dialog that is rendered outside the story's root are **Not found on this page**.
- A native modal dialog or popover inside the story's root can show a mark whose menu cannot be used.
- Marks can be in the wrong place, or missing, for elements in a scroll box under a `scale()` transform and in a `contain: paint` box that does not scroll.
- A row scrolled under a sticky header keeps its mark over the header, and the mark takes clicks there.
- While the story scrolls, a mark lags for about 0.12 seconds, and a click in that time lands on the mark.
- The new comment's box can cover about 20 to 30 px of an element at the right or bottom edge of the story (the same placement as on the canvas).
- If the same text is sent from another tab while this tab's save is not confirmed yet, this tab's box closes for the other tab's thread, and its own save may later land as a second thread without a notice.
- While picking, a story that is still loading does not get presses. Keys sent to it then are stopped in the story's window, but a key listener the story added before the addon's can still see one key.
- After you cancel a comment while picking, the first <kbd>Esc</kbd> closes the toolbar's tooltip; a second one stops picking.
- Not tested: Firefox, Safari, screen readers. Story-page comments were checked in Chrome only, and on a composed Storybook only by hand, with one ref.

## Connect a coding agent

While `storybook dev` is running, the addon serves an MCP endpoint (streamable HTTP) at `/colab/mcp` on the same address and port as Storybook, for example `http://localhost:6006/colab/mcp`. Use the port your Storybook runs on.

**Claude Code:**

```sh
claude mcp add --transport http storybook-colab http://localhost:6006/colab/mcp
```

**Claude Code project config (`.mcp.json`)**, and other clients that use the same `mcpServers` shape:

```json
{
  "mcpServers": {
    "storybook-colab": {
      "type": "http",
      "url": "http://localhost:6006/colab/mcp"
    }
  }
}
```

**VS Code (`.vscode/mcp.json`):**

```json
{
  "servers": {
    "storybook-colab": {
      "type": "http",
      "url": "http://localhost:6006/colab/mcp"
    }
  }
}
```

**Cursor (`.cursor/mcp.json`):**

```json
{
  "mcpServers": {
    "storybook-colab": {
      "url": "http://localhost:6006/colab/mcp"
    }
  }
}
```

The path is different from `@storybook/addon-mcp`'s `/mcp`, so both addons can be installed together. Your agent reads threads when you ask it to, or [as you send them](#send-comments-straight-to-the-agent). The server's instructions tell the agent how to build a collection and how to work through feedback, so a short request is usually enough.

### Tools

The server has 21 tools:

| Tool                       | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `list_collections`         | Every collection with its id, name, arrangement (also as `view`, deprecated), link (`url`), story count and open/total thread counts. Files in the collection folder that are not valid collections are listed under `invalid`, with the reasons.                                                                                                                                                                                                                                                                                                                                                                  |
| `get_collection`           | One collection: name, description, arrangement (also as `view`, deprecated), viewport, link, its stories in order (item id, story id, title, story file, note, viewport, position) and every thread with its location, replies and who spoke last.                                                                                                                                                                                                                                                                                                                                                                 |
| `find_stories`             | Searches Storybook's story index. Every word of the query must appear in the story id, component title, story name or story file. Returns story ids with title, name and story file.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `create_collection`        | Creates a collection with a name, an optional description, arrangement (`view`) and viewport, and stories in order, each with an optional note and viewport. Every story id must be in Storybook's index; unknown ids are named, with stories of the same component suggested, and nothing is written.                                                                                                                                                                                                                                                                                                             |
| `add_stories`              | Adds stories to a collection, at the end or at an index.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `remove_story`             | Removes one story (by item id). Its threads are kept and say the story is no longer in the collection.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `set_story_note`           | Sets or removes the note shown with one story (up to 500 characters).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `set_story_viewport`       | Sets the viewport one story renders at, ahead of its own and the collection's; `null` resets it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `set_section`              | Creates a named section from `name` and `itemIds`, or with `sectionId` renames it, sets which stories are in it, or (`itemIds: []`) removes it and keeps its stories. `create_collection` and `add_stories` take a `section` name per story too.                                                                                                                                                                                                                                                                                                                                                                   |
| `reorder_stories`          | Puts stories in the order of the given item ids; stories not listed keep their order after them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `set_story_positions`      | Places stories on the canvas: `{ itemId, position: { x, y } }`, the top-left corner of the story in pixels at 100% zoom; `null` lets the page lay it out in the arrangement. One write for all of them. `create_collection` and `add_stories` take a `position` per story too.                                                                                                                                                                                                                                                                                                                                     |
| `update_collection`        | Changes a collection's name, description or collection-wide viewport, or arranges its stories: `view` (`grid`, `rows` or `columns`) puts the list in reading order, saves the arrangement and clears every position, as **Arrange** does. With `applyToAll: true` it also clears every story's own viewport in the collection in the same write, as **Apply to all stories** does; without it, those stories keep theirs.                                                                                                                                                                                          |
| `list_threads`             | Threads, oldest first, in one collection or all of them, filtered by `storyId` (threads about one story, from every collection), `status` (`open`/`resolved`), `author` (who started it) or `waitingOn`: `"agent"` lists open threads where the user spoke last, `"user"` those where the agent did. Up to four images from the open threads it returns come with the result; `images` lists every one with the path of its file.                                                                                                                                                                                  |
| `wait_for_comments`        | Waits until you send a comment, then returns its thread, up to `seconds` (45 by default, 240 at most). Returns no threads when nothing came. See [Send comments straight to the agent](#send-comments-straight-to-the-agent).                                                                                                                                                                                                                                                                                                                                                                                      |
| `start_thread`             | Starts an open thread written by the agent, anchored to a story (`{ type: "story", itemId }`), an element (`{ type: "element", itemId, target: { selector } }`), the collection (`{ type: "collection" }`) or the same place as another thread (`{ type: "sameAs", threadId }`). To comment on any story, give the story or element anchor a `storyId` in place of `itemId`: the thread goes to the one collection that contains the story, or to the Inbox (created and given the story as needed) when none does. A story in several collections needs `collectionId`. Takes `images` as `reply_to_thread` does. |
| `reply_to_thread`          | Adds a reply written by the agent. `images` attaches up to four image files: `{ path, name? }`. Does not change the thread's status.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `view_thread_images`       | The images on one thread (`collectionId`, `threadId`), up to 8 at a time; `replyId` picks one message, `"first"` the comment that started it. For the ones `list_threads` leaves out, and for resolved threads.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `resolve_thread`           | Marks a thread resolved. Resolving a resolved thread changes nothing and keeps its original `resolvedAt`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `reopen_thread`            | Marks a resolved thread open again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `show_presence`            | Shows the user that the agent is at one or more stories (`storyIds`), with `state` (`working` or `done`), an optional short `message` and an optional `selector` for the element it is working on. Nothing is saved.                                                                                                                                                                                                                                                                                                                                                                                               |
| `list_uncommented_changes` | Story files whose stories are in a collection and changed while the agent was working, since it last commented on them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

- Every result that names a collection includes its link (`url`), built from the address the agent connected to.
- Each thread says who started it (`author`), who spoke last (`lastAuthor`, `lastMessageAt`) and, while it is open, who is expected to answer (`waitingOn`).
- Everything the agent writes is marked `author: "agent"` and shows in an open collection at once.
- **Viewports** are given by key or name (`"mobile1"` or `"Small mobile"`) or as a width in pixels (`390`, or `"390px"`), from 40 to 4000. The tools check names against the viewport list a collection page last reported to the dev server; until a collection page has been opened since Storybook started, they check against Storybook's default list and say so. The list in the tool descriptions is the one known when the agent lists the tools, so an agent that listed them before you opened a collection may see Storybook's defaults there. An unknown name is rejected, the error names the valid ones, and nothing is written.
- Errors come back as text starting with a code, such as `NOT_FOUND:` or `INVALID_INPUT:`.

### Send comments straight to the agent

A comment or reply goes to your agent as soon as you press <kbd>Enter</kbd>, when the agent is listening. The top of the thread sidebar, and of the Comments panel on story pages, says whether one is: **Agent listening**, **Agent working** (it has your comments; new ones wait until it is ready for more) or **No agent listening**. Each thread says what became of your last comment: **Sent**, then **Picked up**, until the agent answers. With no agent listening it says **Waiting for agent**, and the comment is handed over when one listens.

**Batch** holds your comments back, for a review where the agent should see everything first. **Send** gives them to the agent together. Turning Batch off sends them too.

An agent listens in one of two ways.

**Claude Code, in the background.** Add these hooks to `.claude/settings.json`, with the port your Storybook runs on. While Claude is idle, `colab-wait` waits for a comment and wakes the session with it. You can go on using the session yourself.

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "\"$CLAUDE_PROJECT_DIR\"/node_modules/.bin/colab-wait --url http://localhost:6006",
            "asyncRewake": true,
            "timeout": 86400
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "\"$CLAUDE_PROJECT_DIR\"/node_modules/.bin/colab-wait --url http://localhost:6006",
            "asyncRewake": true,
            "timeout": 86400
          }
        ]
      }
    ],
    "SessionEnd": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "\"$CLAUDE_PROJECT_DIR\"/node_modules/.bin/colab-wait --url http://localhost:6006"
          }
        ]
      }
    ]
  }
}
```

If you use the [`Stop` hook for comments on changes](#have-the-agent-comment-on-its-changes) too, put both in the same `Stop` list. That hook also hands over comments you sent while the agent was working.

**Any other agent, by waiting.** Ask it to "listen for CoLab comments". It calls `wait_for_comments`, works through what you send and calls it again, and stays in its turn until you stop it.

- Sending works only when Storybook is open at `localhost` (or another loopback address) on the computer it runs on, because a sent comment has an agent change your code. Anywhere else, comments are saved and wait to be read, as without an agent.
- A comment goes to one agent: with several listening, the one that began last.
- Until an agent picks a comment up, you can still change or delete it: the agent gets the new text, or nothing. Changing it after that does not send it again, so reply in the thread to tell the agent.
- What is waiting is kept in the dev server's memory. After a restart, ask the agent to work through the open threads.
- If Claude Code is killed rather than closed, its `colab-wait` can stay behind and take a comment. Stop that process if Storybook says an agent is listening when none is.

### See where the agent is working

While an agent changes a story's code, an icon shows on that story on the canvas, with what the agent is doing ("Editing", or its own message) and a check when it says it is done. It is only in the dev server's memory and never in a collection file.

It comes from two places:

- **The agent says so**, with `show_presence`. The server's instructions ask it to. Adding a story and writing a comment show too.
- **Hot updates.** When a file changes, the addon follows its imports to the nearest story files and shows the agent on their stories for 20 seconds. If more than five story files are equally near (a theme or token file), it shows nothing.

A hot update does not say who saved the file. An edit counts as the agent's only within 30 minutes of its last CoLab tool call or [hook](#have-the-agent-comment-on-its-changes), and until its turn ends if you use the hook. A file you save yourself in that time shows as the agent's. An edit to a story that has not been loaded in the browser since Storybook started may not show, unless you edit the story file itself.

**The icon is on the element the agent is changing**, when that is known. In this order:

1. The element the agent named: the `selector` it gave `show_presence`, or the element its comment is on. It has to match exactly one element in the story.
2. The element its last edit changed. The page compares the story as it first renders before and after the edit, or finds what the changed CSS rules match. Several changed elements count as the nearest element around them.
3. Otherwise the icon is at the frame's top left corner.

It stays in the part of the frame that is on screen. If the element is out of view, the icon waits at the edge nearest to it, with an arrow.

It keeps clear of comment pins and open threads: it moves along the element or the frame, and drops its message where only the icon fits. If there is no room at all, it stays where it is.

**Screen readers** announce when the agent starts on a story, says something new about it, or is done, such as "Agent working on Button / Primary: Rewording the label."

An edit can only be placed once it has rendered, so until then the icon is at the frame or at the edit before it. An edit can't be placed when:

- the preview is paused, because the story reloads instead of updating;
- it changes something that shows only after the first render, such as loaded data, or outside the story's root, such as a dialog in a portal;
- it changes nothing in the markup or in a matching CSS rule, such as an event handler, a colour variable on `:root` or a stylesheet that Vite does not serve.

A story that renders differently every time, such as one with a clock, can show the icon on the part that varies. An agent that gives a `selector` avoids all of this.

### Have the agent comment on its changes

So that you can tell what changed when you weren't watching, the server's instructions ask the agent to comment on every story it changed before it finishes. Two additions make this more dependable:

**The skill** says when to comment and what to write. Copy it into your project:

```sh
mkdir -p .claude/skills
cp -r node_modules/storybook-addon-colab/skills/colab-comment-changes .claude/skills/
```

**The hook** (Claude Code) does not rely on the agent remembering. When the agent is about to stop and a story in a collection changed without a comment, the hook sends it back once with the list. It asks once per change, so the agent can still decide that a refactor needs no comment. Add it to `.claude/settings.json`, with the port your Storybook runs on:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "http", "url": "http://localhost:6006/colab/agent-hook", "timeout": 5 }] }
    ],
    "Stop": [{ "hooks": [{ "type": "http", "url": "http://localhost:6006/colab/agent-hook", "timeout": 5 }] }]
  }
}
```

`UserPromptSubmit` tells the addon that an agent is at work, so its edits show from the start of a turn. When Storybook is not running, the hooks do nothing. The dev server can't tell agents apart: with several at once, one may be asked about another's change.

### Have Storybook run the agent

Instead of switching to a terminal, you can send a thread to a coding agent from the page. The dev server starts the agent, gives it the thread and this Storybook's MCP endpoint, and the agent works in your project and replies in the thread. It speaks the [Agent Client Protocol](https://agentclientprotocol.com) (ACP), so any agent that does can be used.

It is off until you list agents in the addon's options:

```ts
addons: [
  {
    name: 'storybook-addon-colab',
    options: {
      agents: ['claude-acp'],
    },
  },
],
```

Each entry of `agents` is one of:

| Entry                                                                               | Meaning                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'claude-acp'`                                                                      | An agent from the [ACP registry](https://agentclientprotocol.com/registry), by its id there. It is started with `npx` or `uvx`, which must be installed; agents the registry only offers as a download are not supported. |
| `{ registry: 'gemini', name: 'Gemini', mode: '…', env: { … } }`                     | A registry agent with a different name, session mode or environment.                                                                                                                                                      |
| `{ name: 'My agent', command: 'node', args: ['agent.mjs'], env: { … }, mode: '…' }` | A command of your own that speaks ACP on its standard input and output.                                                                                                                                                   |
| `'*'`                                                                               | Every registry agent that can be started.                                                                                                                                                                                 |

The first entry is the default. The registry is read when the dev server starts and a copy is kept in Storybook's cache; if it can't be reached and there is no copy, registry agents are left out and your own commands still work. Agents use your own sign-in: sign in once in a terminal before you use one from the page (`claude`, `codex`, `gemini`, …).

**On the page**, with Comments on:

- **Ask agent** is the sparkle button next to **Resolve** on an open thread, on a collection page and in a story page's Comments panel. It sends that thread.
- **Send N to …**, above the thread list, sends every open thread you wrote last in. With several agents, the menu next to it picks the one to use; your browser remembers it.
- While the agent works, the thread says so, with what the agent is doing when you open it and a **Stop** button. The bar above the list counts the threads the agent is working on, has queued, or needs you for, and **Stop all** cancels them. When nothing is waiting to be sent, the bar still names the agent threads go to.
- **Show agent activity**, in an open thread the agent was sent, lists what the agent was given, said, did and asked there. **Chats**, in the bar, shows the same for every thread the agent was sent in this collection, in place of the thread list: the one it is working on first and open, then the queued ones, then the finished ones. **Open thread** takes you back to the thread.
- When the agent asks before it acts, the thread shows what it wants to do with the agent's own choices. These threads count under **Waiting on me**. CoLab's own tools, such as replying in the thread, are allowed without asking.
- If the agent can't be started or stops with an error, the thread says why and offers **Try again**.

**One chat per thread, or one for all.** By default each thread has its own chat (one agent session) and the agent works on one thread at a time; the rest wait in a queue. A thread can be stopped or tried again on its own, and its chat is about that thread only. To have threads sent together reach the agent in one chat, set `agentChats`:

```ts
options: { agents: ['claude-acp'], agentChats: 'shared' },
```

With `'shared'`, **Send N to …** gives the agent all N threads in one turn, so it reads them together and can make one change that answers several; it is still asked to reply in each. They then move together: they show the same state, **Stop** on one stops the chat for all, and an error fails all that were in it. **Ask agent** on a single thread is the same in both modes.

A thread you send again continues the chat it was last in, so the agent remembers what it did there. If the agent ends its turn without replying in the thread, the dev server posts its answer as the reply; in a shared chat, where the last words answer no thread in particular, it posts a note that points to the chat instead. If it changed a story in a collection without commenting on it, it is asked once to do so, like [the hook](#have-the-agent-comment-on-its-changes) does. Runs live in the dev server: they carry on when you close the page, and end when Storybook stops.

**What the agent may do** is its session mode. Without `mode`, an agent starts in its own default, which for some agents comes from your own settings for it. `claude-acp` from the registry starts in `acceptEdits`: it edits files without asking and asks before anything else, such as running a command. Set `mode` to change that, for example `{ registry: 'claude-acp', mode: 'default' }` to be asked about edits too.

### What a thread's location contains

Every thread returned by the tools has a `location`. For a thread on an element:

```json
{
  "type": "element",
  "itemId": "item-header01",
  "inCollection": true,
  "storyId": "example-header--logged-out",
  "title": "Example/Header",
  "storyFile": "./src/stories/Header.stories.ts",
  "selector": "button.storybook-button--secondary",
  "role": "button",
  "name": "Log in",
  "text": "Log in",
  "html": "<button type=\"button\" class=\"storybook-button storybook-button--small storybook-button--secondary\">Log in</button>",
  "match": { "state": "matched" }
}
```

- `storyFile` is the story's import path; `selector` is a CSS selector relative to the story's root element.
- `html` and `text` are the element's markup and text when the thread was started, each cut to 2000 characters.
- `role` and `name` are the element's accessible role and name, when it has them.
- `context` is added when the story has several elements that look the same (each row's "Delete"): it is the text of the nearest ancestor that tells this one apart, such as its row.
- `inCollection` is `false` when the story has since been removed from the collection; the location still names the story.
- `match` is what a collection page or story page last found for the element: `matched` (the pin is on it), `ambiguous` with `matches` (the selector matches that many elements, so the pin is on none of them; start a new thread with a more specific selector), `missing` (no element matches, the one that does has another role, or the element is gone or takes no space, as with `display: none`), or `unchecked` (no page has looked for it since Storybook started). `ambiguous` and `missing` mean the pin is detached: the user can re-pin it from the story page.

A thread on a whole story has `type: "story"`, `itemId`, `inCollection`, `storyId`, `title`, `storyFile` and, if it was pinned at a spot, `offset: { x, y }` from the story's top-left corner. A thread in the collection has `type: "collection"` and nothing else.

The location describes the element as it was when the thread was started. It does not say whether the pin is currently attached on the page (see [How comment pins find their element](#how-comment-pins-find-their-element-and-when-they-dont)).

### Security

The endpoint has no authentication, like the rest of Storybook's dev server. Anything that can reach the dev server can read and write your collections through it, and read the images in their comments. Only a program on the same computer can attach image files.

- With the default host, Storybook listens on your machine only. The endpoint also refuses browser requests whose `Origin` is not an allowed host, so a web page on another site can't call it through your browser.
- **If you run Storybook with `--host 0.0.0.0` and no `core.allowedHosts`, Storybook accepts every host name.** Then anyone on your network can read and write collections, and so can a web page using DNS rebinding, because the Origin check accepts every host too. Listing the host names you use blocks DNS rebinding and requests made under other host names:

  ```ts
  export default defineMain({
    // …
    core: { allowedHosts: ['my-laptop.local'] },
  });
  ```

  `allowedHosts: true` turns the check off entirely; avoid it.

  Sending comments to the agent does not follow these rules: whatever host you use, it works only from the computer Storybook runs on.

  `allowedHosts` does not make the endpoint private: anyone who can reach your machine's IP address can still read and write collections. Do not use `--host 0.0.0.0` on a network you don't trust.

**Running agents from the page** ([Have Storybook run the agent](#have-storybook-run-the-agent)) lets whatever can reach the dev server have code edited and commands run on your machine, so it is more guarded than the endpoint:

- It is off unless `agents` is set, and only the development server runs agents; a static build never does.
- The page can only choose among the agents you listed. It sends an agent's id, never a command. With `'*'`, that list is every agent in the ACP registry, each of which `npx` or `uvx` downloads and runs when chosen; list the ones you use instead if you'd rather not trust the whole registry.
- Agents are not started when Storybook listens on an address other machines can reach (`--host 0.0.0.0`, a LAN address). To allow it anyway, set `COLAB_AGENTS_ANY_HOST=1`; then everything under "If you run Storybook with `--host 0.0.0.0`" above applies to running agents too.
- Agents are not started either when `core.allowedHosts` in `.storybook/main` names other hosts or is `true`: that setting switches off the checks that keep other websites and machines off the dev server's channel. `COLAB_AGENTS_ANY_HOST=1` allows it too.
- From the ACP registry, only an npm or PyPI package name with a version is started. A registry entry cannot set variables that decide what code runs (`NODE_OPTIONS`, `PATH`, `npm_config_*` and the like); its other variables are passed to the agent.
- **Stop** asks the agent to end its turn. An agent that has not done so after five seconds has its process ended, and is started again for the next thread.
- An agent's process is ended after fifteen minutes without a thread to work on, when the dev server closes, and when Storybook exits, also if it was still starting. What a failed agent printed goes to Storybook's terminal, not to the page.
- **Send N** asks you to confirm before several threads go to the agent, and a permission request shows the command or files with the agent's own title when the agent gives them.
- If the ACP registry could not be read, it is read again the next time you send a thread, at most every thirty seconds.
- A thread's text is the agent's instructions. Collection files are in your repository, so a thread written by someone else, for example in a branch you checked out, reaches the agent when you send it. Read a thread before sending it, as you would a script before running it, and keep a mode that asks before commands run.

### Guide the visible local Storybook

A coding agent, or any program you run on the same machine, can move the Storybook you have open: show a story or a collection, control the canvas, or walk you through comments. It works on macOS and Linux with no setup, whenever Storybook listens on `127.0.0.1` only, as it does unless you pass another `--host`. Leave exactly one Storybook tab visible, at the `http://127.0.0.1:<port>/` address Storybook prints; a tab at `http://localhost:<port>/` can't be guided.

```sh
node_modules/.bin/storybook dev --exact-port -p 7178
```

From the same project directory and OS account, use Storybook's attached tools CLI. Use `find_stories` or `get_collection` for IDs. Replace these example IDs and widths with your own.

```sh
node_modules/.bin/storybook tools --attach --port 7178 colab-guide --help
node_modules/.bin/storybook tools --attach --port 7178 --json colab-guide show-story --storyId page--home
node_modules/.bin/storybook tools --attach --port 7178 --json colab-guide show-story --storyId page--home --anchorKind heading --anchor "Recent activity"
node_modules/.bin/storybook tools --attach --port 7178 --json colab-guide show-collection --collectionId review
node_modules/.bin/storybook tools --attach --port 7178 --json colab-guide show-collection --collectionId review --itemId item-3 --viewport 390 --anchorKind id --anchor activity
```

The CLI returns `confirmed: true` only after the visible manager acknowledges the exact target. The direct local `node node_modules/storybook-addon-colab/dist/guide.js PORT story STORY_ID` and `… PORT collection COLLECTION_ID` commands return `ok: true` and `visible: true` instead.

Both forms accept `heading` plus an exact accessible name or `id` plus a stable HTML ID. A jump scrolls or moves the collection camera once and outlines the target for three seconds. It leaves paused frames paused. Guidance uses Storybook 11's embed setting during standalone story selection to skip play. Stories that require play to mount may time out.

- A missed target can leave the requested story open. The guide never tries a different heading, frame or width.
- Visibility means the browser reports a visible top-level manager on this exact origin. Other windows count even when unfocused. No visible tab, several visible tabs, a nonresponding manager or a change of tabs fails the request. Reload a disconnected manager after restarting the server.
- Commands expire in ten seconds. No web page or other machine can send them: only programs run by the same OS account, from the same project directory. Both CLI forms share the same owner-private Unix socket. The toolset rejects SDK and MCP transport. Guidance is unavailable through the collection MCP endpoint. Sandboxed clients need local socket access. No guidance endpoint runs in a static build.

#### Control the active collection

Use `canvas` after opening a collection. It never switches collections. Find the exact frame and section IDs with `get_collection` and thread IDs with `list_threads`.

```sh
node_modules/.bin/storybook tools --attach --port 7178 --json colab-guide canvas --collectionId review --action state
node_modules/.bin/storybook tools --attach --port 7178 --json colab-guide canvas --collectionId review --action fit --sectionId section-1 --zoomOut
```

| Action        | Arguments and effect                                                                                                                                                                                                                    |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`       | Read the zoom, world center, ordered selection, primary frame, sidebar, discussion and collection revision.                                                                                                                             |
| `fit`         | Fit all, or give one of `--sectionId`, `--itemId` or `--selection`. Add `--zoomOut` to cap the fit at the next lower zoom level. Check `clipped` at the 2% minimum.                                                                     |
| `pan`         | Give `--direction left`, `right`, `up` or `down` for 50 screen pixels, or add `--large` for 200.                                                                                                                                        |
| `zoom`        | Give `--step in` or `out`, or `--scale` from 0.1 to 4.                                                                                                                                                                                  |
| `select`      | Give `--itemIds a,b`. The last item becomes the primary frame in the URL.                                                                                                                                                               |
| `pins`        | Give `--mode show` or `hide` for pins and the threads open at them, as <kbd>Shift</kbd>+<kbd>C</kbd> does. The list stays as it is.                                                                                                     |
| `sidebar`     | Give `--mode open` or `close` for the list only. This is the person's own setting, kept in their browser. For a toggle, read the current state first. `sidebar` is the setting and `sidebarVisible` says whether the list is on screen. |
| `discussion`  | Give `--threadId` and `--mode open` or `close`. Closing a discussion leaves the setting for the list as it was. Check `discussion`: `pin` for a thread open at its pin, `sidebar` for one that is only in the list.                     |
| `plan-layout` | Give `--revision` from state, `--itemIds a,b` in order, `--view grid`, `rows` or `columns`, and `--placement here`, `right` or `below`. Returns proposed positions without writing.                                                     |

Pins, the thread list and comment mode are independent, and `canvas` never turns comment mode on, so stories stay clickable. Opening a thread shows pins, unless the person or the agent hid them: then it fails with `pins hidden`. Show pins, or open the list first to read the thread there. A thread with no pin opens in the list, which shows while that thread is open even if it is set to closed.

Camera moves preserve the manually saved view. Stop on interruption and read state again. Commands can be refused during editing, reflow, a live replay risk or when a selector-only pin could cause an automatic file edit. Lists accept up to eight IDs and 200 characters including commas. If `selectionCount` exceeds the returned list length, the selection was omitted. Never act on it as a complete list.

For a request like “group all error screens”, match exact IDs using collection metadata. Use `set_section` alone for ordinary grouping. It replaces membership and can clear positions before saving membership. For custom layouts, plan after any membership change. Rows stack vertically and columns run horizontally. Plans require settled measurements without temporary widths and reject movement of other frames or collisions. A conflict can return `affectedNeighbors` without positions. Stop there. Recheck the revision, selection and positions before an authorized `set_story_positions` write. Use `reorder_stories` for list order. Whole-collection `update_collection` with a view clears every saved position. These writes have no atomic revision check or guaranteed browser Undo. Reread after each write, report partial changes before proceeding and verify settled layout, membership, anchors and replies.

#### Walk through pinned comments

Open the collection first. For a foreground tour, supply its ID and an ordered list of up to 20 thread IDs from that collection. Use the same project directory and account as above.

```sh
node node_modules/storybook-addon-colab/dist/guide.js 7178 tour-session review pin-a,pin-b
```

Send one JSON line at a time. Wait for each confirmed pin and use its ID as the next `from`. Resolved stops are skipped. A missing or ambiguous target fails the move.

```jsonl
{"seq":1,"action":"show","pin":"pin-a"}
{"seq":2,"action":"next","from":"pin-a"}
{"seq":3,"action":"end"}
```

Each move takes the canvas to the pin and opens its thread there, turning Comments on, so you can read and answer it while you talk to the agent. The keyboard focus stays where it was. If you had shown pins with <kbd>Shift</kbd>+<kbd>C</kbd>, Comments stays off and the stories stay clickable. A move fails while you are typing a reply, while a comment you started on the canvas is unsent, or with `pins hidden` if you hid pins. Threads on a whole story or a whole collection have no element to point at and can't be tour stops.

Use `previous` to go back. While viewing a tour, use the left and right arrow keys outside story controls and text fields, or Escape to leave it. The last thread stays open until you close it or the agent shows something else. End the session when done. It expires after 90 seconds idle or 10 minutes total.

Only with approval to resolve the prior thread, include `"resolve":"pin-a"` in the second line. The write starts after the new target is confirmed. Wait for a separate `"resolution":"confirmed"` result before reporting the change. Each sequence number runs at most once.

An authorized local stdio client can substitute `tour-mcp` for `tour-session` to keep one foreground attachment open. Call `tour_turn` with the same fields and check `tour_resolution` by sequence number before ending. This process has no remote listener and does not register itself with any host.

To continue into a second collection, append its ID and thread list to either invocation. Pin IDs must be unique across the route, with at most 20 in total.

```sh
node node_modules/storybook-addon-colab/dist/guide.js 7178 tour-session first pin-a,pin-b second pin-c,pin-d
```

CoLab prioritizes the current story, then the next and previous stories, moving outward to at most five distinct frames. One of those frames can belong to the other collection. The manager confirms a move against the rendered target in the visible collection. Ending the tour releases the reservations. This timing excludes any delay connecting a client to the machine.

## Canvas performance

Pan and zoom use a single camera transform. Manual gestures save the last view after 150 ms of quiet or when leaving the canvas. Back can reuse the mounted canvas within a preview. A page reload still creates new documents.

Two independent options are available in local development on `--host 127.0.0.1`. Both default to off. Static builds install neither service.

### Park Live stories

Use `COLAB_PARK_LIVE=1` to retain edited Live documents and drafts when changing collections. Hidden Live frames suspend function timers, animation frames, running document animations and playing file media. Returning resumes pending timers with their remaining delay. The same option quiets only passive, already painted Auto previews during a camera gesture; those documents keep their pixels and resume at settlement or when you interact with them. Focused, inspected, selected, draft-bearing and explicitly Live stories aren’t suspended by camera motion. Closing explicit Live when done frees capacity. Each retained Live document costs memory. This does not stop workers, network activity, string timers or asynchronous tasks that run outside those APIs.

### Image overviews for public fixtures

Use only with deterministic public stories whose complete rendering inputs you control. Keep stories with private data, user input, remote resources, sign-in, variable content or untracked dependencies on real frames. The project owns capture and must verify the output. A cold browser capture can cost more than rendering the story. For large canvases prepare the approved images in memory before review.

1. Copy [the example renderer](examples/overview.mjs) into your project, with `playwright-core` available in development. The example runs a fresh local headless Chromium for a requested frozen projection. It requires an identical browser user agent, device scale, color scheme and motion preference. Use a matching renderer for headed profiles. Do not override a user agent to bypass a mismatch.
2. Supply the provider in `.storybook/main`. Configure the full story viewport and exact globals used in the collection, plus the complete project-relative dependency list. For example, with the repository's button story and a 400 × 200 frame, use the following options.

```js
import { publicOverviews } from '../examples/overview.mjs';

const overview = publicOverviews({
  executablePath: process.env.CHROME,
  agent: process.env.OVERVIEW_USER_AGENT,
  dpr: 1,
  motion: false,
  scheme: 'light',
  frames: [
    {
      storyId: 'example-button--primary',
      width: 400,
      height: 200,
      viewport: '400-100pct',
      revision: 'v1',
      dependencies: ['src/stories/Button.stories.ts', 'src/stories/Button.tsx', 'src/stories/button.css'],
      levels: [
        { zoom: 0.25, dx: 0, dy: 0 },
        { zoom: 0.5, dx: 0, dy: 0 },
      ],
    },
  ],
});

// Use this entry in addons.
const addon = { name: 'storybook-addon-colab', options: { overview } };
```

3. Start with `COLAB_OVERVIEW=1 storybook dev --host 127.0.0.1 --port 6006`. Leave the flag unset to return to the regular iframe path.

At 1× the example produces 100 × 50 and 200 × 100 PNGs. Each level uses the original CSS viewport, the configured zoom and subpixel offsets `dx` and `dy` in physical pixels in [0, 1). Optional `bucket` pads the right edge to a physical pixel width. A custom `capture({ url, width, height, level, cols, rows, key, signal })` must return a fresh browser-composited PNG of exactly `cols` × `rows`, or `undefined` on uncertainty. Honor cancellation and never reuse an image across revisions. The server derives the frozen URL and dimensions from the project configuration. Clients can only request listed keys.

If quick sidebar switches reload the whole preview during the accessibility addon's `afterEach`, set `collectionA11y: 'document'` alongside `collectionDir` in the CoLab options. This opt-in limits axe to the collection document in development. It still checks the canvas controls and iframe elements, but skips traversing nested documents, which may be frozen. Check each underlying story separately for issues inside it. Ordinary stories, static builds and projects omitting this option keep their existing settings.

During a collection switch, the old view stays inert until a destination preview is available or the 1.4 second handoff expires. Ready images can appear while other frames are still loading. Pending items keep their space and keyboard order. The progress indicator counts visible previews. A measurement alone supplies no pixels.

When image overviews are enabled, CoLab keeps some already rendered stories warm for a return visit. The limits below count documents and CSS layout area. They do not cap browser memory or the total number of iframes.

- The previous canvas can keep five ready frozen documents, or up to twelve visible controls if their combined area fits within 480,000 square CSS pixels. Paused stories with verified dimensions can stay in addition to that visible set.
- Each canvas can keep up to six measured pauses without a matching image, totaling at most 24 × 1,048,576 square CSS pixels. Up to three older collections share a return allowance of twelve ordinary paused or selected documents and the same total area across those collections.
- Regional providers can also keep up to fourteen measured detail documents across the entire preview, totaling at most 96 × 1,048,576 square CSS pixels. This includes the active page. When zoom or measured size makes a signed image insufficient, the replacement uses this allowance if the canvas has more than six items or the frame exceeds 4 × 1,048,576 square CSS pixels. Smaller replacements use the ordinary allowance.
- With `COLAB_PARK_LIVE=1`, collections protected by Live stories or drafts are excluded from ordinary collection eviction. There is no fixed count limit on those collections. Pause Live and finish or discard drafts to release them.

Shared images are keyed by rendering inputs within this dev server, independent of collection IDs. Change `revision` and restart for inputs outside Vite's watch graph. Vite file events invalidate the declared dependents, including shared styles. Unknown changes invalidate all variants. Collection JSON changes alone keep the cache. Affected frames fall back to the real story and regenerate on demand. Normal Storybook HMR can still refresh real iframes.

Images are inert. Selected, inspected and Live frames, open threads and drafts use real documents. Resolved history alone can stay on an overview. During inspection a point placed on a loading image becomes a story pin only when the matching document and bounds are ready. Escape cancels it. A matching overview remains until the waking story is ready, with no timed transition. Above the highest level or on errors the canvas uses real stories. New passive work waits for motion to settle.

The server caches up to 8 MiB of PNGs. Each preview caches up to 4 MiB of compressed blobs. The decoded image budget starts at 48 MiB. A provider that opts into `largeDecodedCache` raises it to 96 MiB, or 160 MiB when the manifest also enables `regionalDetail` with a top detail crop. Decoded entries reuse their object URLs across collection switches. The cache evicts idle detail levels before the smallest idle projection, in order of last use. At 48 MiB, it can also replace distant sharp images with smaller copies to make room for nearby frames. On return at the same zoom it can restore detail from verified compressed bytes, one image at a time. A working set larger than the budget can still show temporarily softer previews. When space permits, the preview downsamples a large verified PNG in memory to keep a small inert image ready while a returning detail level decodes. This image expires with its source. Active images, pending decodes and these smaller copies share the same limit. These budgets exclude browser processes, real frames and any provider-owned preparation.

For trusted preflight measurements without an image, supply the same render inputs with `levels: []`. This reserves the measured footprint while the real frame loads. A source change retires the hint until a new preflight. Keep temporary server state such as `XDG_STATE_HOME` outside the watched project tree to avoid invalidating these measurements at startup.

One queue starts a single new story document at a time. Current interactions and tour stops take precedence over lookahead and passive visible frames. A frame already starting keeps its slot until it settles, is canceled or times out.

With the local overview enabled, collection switches keep the outgoing page inert until the destination has content, an error, or the 1.4 second handoff limit expires. In Vite development, frozen canvas frames use the same queue for hot updates when Vite awaits its before-update listeners. A previous frozen document can remain visible with an Updating label while its replacement loads. Invalidated images are removed immediately. Live stories, standalone stories and full page reloads follow Storybook’s normal lifecycle.

The configured frame width and height must be the original CSS dimensions of the stable rendered story. A 400 × 40 story rendered as a 100 × 10 image still occupies 400 × 40 canvas units. A fixed viewport height takes precedence. Zoom, capture padding, subpixel offsets and playback scroll never determine the layout height. If the measured size changes, update the provider's dimensions and revision before serving the new render.

To check the packaged addon from this repository, run `pnpm build`, set `CHROME` to an installed Chromium executable and run `node scripts/verify-overview.mjs`. The check creates three disposable collections and edits only its own copy of the example stylesheet.

## Collection file format

One JSON file per collection, named after its id: `.storybook/collections/design-review.json`. The addon writes these files itself; you can also edit them by hand, and an open collection picks up the edit.

```json
{
  "schemaVersion": 3,
  "id": "design-review",
  "name": "Design review",
  "description": "Header and button polish before the 0.2 release.",
  "view": "grid",
  "viewport": { "name": "tablet" },
  "createdAt": "2026-11-25T15:00:00.000Z",
  "updatedAt": "2026-11-25T15:30:00.000Z",
  "items": [
    { "id": "item-header01", "storyId": "example-header--logged-out", "note": "Check the Log in button weight." },
    { "id": "item-button01", "storyId": "example-button--primary", "viewport": { "width": 390 } },
    { "id": "item-page01", "storyId": "example-page--logged-in" }
  ],
  "threads": [
    {
      "id": "thread-login01",
      "author": "user",
      "body": "Make the Log in button secondary.",
      "status": "open",
      "anchor": {
        "type": "element",
        "itemId": "item-header01",
        "target": {
          "storyId": "example-header--logged-out",
          "title": "Example/Header",
          "importPath": "./src/stories/Header.stories.ts",
          "selector": "header > div > div:nth-of-type(2) > button:nth-of-type(1)",
          "html": "<button type=\"button\" class=\"storybook-button storybook-button--small storybook-button--secondary\">Log in</button>",
          "text": "Log in",
          "role": "button",
          "name": "Log in"
        }
      },
      "createdAt": "2026-11-25T15:10:00.000Z",
      "replies": [
        {
          "id": "reply-agent01",
          "author": "agent",
          "body": "Done: Header now passes primary={false} to the Log in button.",
          "createdAt": "2026-11-25T15:20:00.000Z"
        }
      ]
    },
    {
      "id": "thread-button01",
      "author": "agent",
      "body": "This story has no disabled state yet. Add one?",
      "status": "open",
      "anchor": { "type": "story", "itemId": "item-button01", "storyId": "example-button--primary", "x": 24, "y": 12 },
      "createdAt": "2026-11-25T15:28:00.000Z",
      "replies": []
    },
    {
      "id": "thread-space01",
      "author": "agent",
      "body": "Should the button sit closer to the header?",
      "status": "resolved",
      "anchor": { "type": "collection" },
      "createdAt": "2026-11-25T15:25:00.000Z",
      "resolvedAt": "2026-11-25T15:30:00.000Z",
      "replies": []
    }
  ]
}
```

- `id` is a lowercase slug (letters, digits, single dashes) and must match the file name. Timestamps are ISO strings in UTC. Ids are unique across items, threads and replies.
- `name` is up to 200 characters, `description` (optional) up to 2000.
- `view` is the arrangement for stories without a position: `"grid"` (the default), `"rows"` or `"columns"`. `"canvas"`, written by 0.2, is read as `"grid"`.
- `viewport` (optional, in the collection and on each item) is `{ "name": "<key>" }`, a key in your project's `parameters.viewport.options` (or Storybook's defaults: `mobile1`, `mobile2`, `tablet`, `desktop`), or `{ "width": <40–4000> }` in CSS pixels. Absent means the default; see [Viewports](#viewports) for the order of precedence.
- **Sections** (`sections`, optional) are `{ id, name }`, the name up to 100 characters. The stories in a section are the items whose `sectionId` is its id; an item can't name a section that isn't listed.
- **Items** are `{ id, storyId, name?, note?, viewport?, position?, height?, sectionId? }`, in list order: the order the canvas lays out stories without a position in. **Arrange** rewrites it to the reading order on the canvas before it clears the positions. `position` is `{ "x": <integer>, "y": <integer> }`, the story's top-left corner on the canvas in pixels at 100% zoom, from -1,000,000 to 1,000,000; absent means the canvas lays it out in the arrangement. `height` is the story's height on the canvas in pixels (its body, title bar excluded), from 40 to 20,000; the story scrolls inside it, and absent means it is as tall as it renders. A story's width is its viewport. `note` is up to 500 characters. The same story can appear in more than one item. Each item can have its own canvas label in `name`, up to 200 characters.
- **Threads** are `{ id, author: "user" | "agent", body, status: "open" | "resolved", anchor, createdAt, editedAt?, resolvedAt?, replies }`. `resolvedAt` is present exactly when `status` is `"resolved"`. **Replies** are `{ id, author, body, createdAt, editedAt? }`. `editedAt` is when the text was last changed. Both may have `images`, one to four of `{ file, width, height, name? }`, where `file` is the name of a file in `images/<collection id>/` beside the collection; a message with images and no words has the body `[image]`. Versions before this one ignore `images` and drop it when they next save the file. A `body` is trimmed text of 1 to 10,000 characters; a file with a longer one is shown as invalid, and the agent tools refuse one with an error that says the limit.
- **Anchors** are one of:
  - `{ "type": "element", itemId, target }`: an element inside a story.
  - `{ "type": "story", itemId, storyId, x?, y? }`: a whole story; `x` and `y` (both or neither) are where it was clicked, in the story's own pixels from its top-left corner.
  - `{ "type": "collection" }`: the collection as a whole.

  An `itemId` can point to an item that has since been removed; the target or `storyId` still names the story.

- **Element targets** are `{ storyId, title, importPath, selector, html, text }` plus these optional fields:
  - `role`, `name`: the element's accessible role and name.
  - `context` (up to 300 characters): text of the nearest ancestor that tells the element apart from look-alikes, such as its row.
  - `lookAlikes` (2 or more): how many look-alikes the story had when the thread was started. It helps the page find the element again; it is not included in the MCP output.

  An agent's target can be just `{ selector }` (with empty `html` and `text`); the page fills in the rest when the selector matches exactly one element.

- **Files from older versions are not opened.** This version reads `schemaVersion: 3` only. A file written by 0.1.0 (`schemaVersion: 1`) or by a 0.2.0 pre-release (`schemaVersion: 2`, from when a collection was called a canvas) is listed as a broken collection with an error that names the file and says it was written by an older version; recreate it (see the 0.2.0 entry in the CHANGELOG). The addon never upgrades, overwrites or deletes such a file.
- A file with an unknown `schemaVersion`, or one that doesn't validate, is shown as a broken collection that you can delete; the addon never overwrites it. Unknown keys are dropped on the next write.

## Known limitations

- Comment mode picks elements with the pointer; from the keyboard you can only start a thread on a whole story. Pins are buttons you can reach with <kbd>Tab</kbd>.
- Elements inside a shadow root or a nested iframe can't be commented on individually; comment on the story instead.
- On the page, people can't start a thread on the whole collection or edit a story's note; agents can, and so can a hand edit of the file. There is no delete for threads.
- Opening a whole-story thread pinned at a spot fits the story in view, but doesn't scroll inside the story to that spot.
- A thread's pin sits at its element's top-right corner. When that corner is at the top or right edge of the story, the pin moves inside the story: below the element if there is room, otherwise over the element's corner.
- To know each story's own viewport, the collection page loads each story's CSF module once (not its rendering), so a story file with side effects at import time runs them on the collection page too.
- Only one Storybook dev server should use a collection folder at a time. Two servers writing the same files can lose each other's writes.
- When there are no collections yet, Storybook prints `No story files found for the specified pattern: …/collections/*.json` at startup. It is harmless; Storybook gives addons no way to silence it.
- **Sidebar icons depend on Storybook's sidebar markup.** Storybook has no option to change a row's icon, so the addon swaps it with a stylesheet. If a Storybook update changes that markup, the rows show Storybook's default icons again; nothing else breaks.
- **Sidebar counts use `sidebar.renderLabel` and `sidebar.renderAriaLabel`.** If your `.storybook/manager` sets either, the addon keeps your function: your label is shown as you render it, with the number after it. A `setConfig({ sidebar })` that runs later, for example in another addon's `register` callback that runs after this one, replaces the addon's functions, and the number goes away (the icons stay).
- **Agents run from the page work one thread at a time**, and their runs and chats are kept in the dev server's memory: restarting Storybook forgets them, and with them each thread's session. A chat keeps its latest 400 entries. Registry agents that are only distributed as a download can't be started.
- **A permission request names its tool as the agent describes it.** Only Claude's agent says which MCP server a tool belongs to, so with other agents you may be asked to allow CoLab's own tools, such as replying in the thread.
- Real-time multi-user editing, accounts and permissions are out of scope. So are drawing, image export and sending screenshots of the collection to the agent (people can [add images to comments](#images-in-comments)).

## Development

```sh
pnpm install
pnpm build            # build the addon with tsup (the example Storybook loads dist/)
pnpm storybook        # the example stories with the addon, on port 6006
pnpm test             # unit tests (Vitest)
pnpm test:stories     # every story's play function, plus real-input tests, in Chromium (after pnpm build-storybook)
pnpm lint && pnpm typecheck
pnpm exec playwright-core install --only-shell chromium  # once per locked browser revision
pnpm check:canvas     # same 19-frame regression suite as CI
pnpm check:browser    # browser checks in the installed Chrome (see below)
```

The repository ships two example collections in `.storybook/collections/` (`component-review.json` and `testing.json`); they appear under **Collections** in the sidebar when you run `pnpm storybook`.

`pnpm check:canvas` runs the [canvas regression suite](docs/qa/canvas-suite.md) on generated fixtures. It checks the 375 → 700 → 375 width reversal, Live during a stalled preview, 19 retained documents at 94% and sharpness on 52.3% returns. The report map lists replay steps, known limits and the separate release review.

`pnpm check:browser` runs `scripts/check-story-frame.mjs` and every `scripts/check-collection-*.mjs` in the installed Google Chrome through `playwright-core` (set `CHROME` to its executable if it is not in `/Applications`). It starts its own Storybook on port 6190 (set `PORT` to change it) from `scripts/check-storybook`, which loads the addon from `src/` with the example stories and the check-only stories in `scripts/fixtures`, and keeps collections in a temporary `.sb-checks/` folder (set `CHECK_WORK_DIR` to use another one) that is deleted afterwards, so it never touches `.storybook/collections`. Pass words to run some of the checks only: `pnpm check:browser threads menu`. Some checks edit or delete a story file in `scripts/fixtures` and put it back; the command restores any fixture that is missing (from git) before and after the run, also when it had to kill a check that hung. CI runs the reliable subset on every push (`.github/workflows/browser-checks.yml`, the `CHECKS` list); add a check there once it passes reliably.

`pnpm screenshots` regenerates the README screenshots in `assets/screenshots/` (`scripts/readme-screenshots.mjs`). Like the browser checks, it starts its own Storybook (port 6197, `PORT` to change it; config in `scripts/screenshot-storybook`) with a temporary `.sb-screenshots/` collection folder (`WORK_DIR` to use another; `SB=<url>` uses a Storybook that is already running). It builds the scene the way a person and an agent would (the collection over MCP, a comment through comment mode, the agent's reply over MCP), then takes every shot in Storybook's light theme (`<name>.png`) and dark theme (`<name>-dark.png`): `hero`, `threads`, `thread`, `commenting`, `arrange-menu`, `viewport-menu`, `collection-menu`, `canvas` and `sidebar`. It captures at 1440 × 900 at 2x and scales full-window shots to 1600 px wide; close-ups keep their 2x pixels. `ONLY=hero,thread pnpm screenshots` makes some of them. Compress the PNGs before committing, for example with `npx -y pngquant-bin --quality 80-95 --strip --force --ext .png assets/screenshots/*.png` and `npx -y oxipng -o 4 --strip safe assets/screenshots/*.png`.

### Visual tests

The **Chromatic** workflow ([`.github/workflows/chromatic.yml`](.github/workflows/chromatic.yml)) runs [Chromatic](https://www.chromatic.com/docs/) on every push: it builds the addon and the example Storybook, publishes the Storybook and compares a snapshot of each story with its accepted baseline. Options are in [`chromatic.config.json`](chromatic.config.json); the project token is the repository secret `CHROMATIC_PROJECT_TOKEN`, so the job skips Chromatic in forks.

- **Review changes in Chromatic, not in the job log.** Visual changes do not fail the job (it fails only when the Storybook does not build or a story errors). Chromatic's **UI Tests** check on the pull request stays pending until someone accepts or denies the changes, and that check is what to wait for before merging.
- **Baselines.** Changes merged into `main` are accepted automatically (`autoAcceptChanges`), so `main` stays the baseline for new branches.
- **What is snapshotted.** Every story in the static build, in Chromatic's capture browser. The repository's own collections are in the static build, read-only, with snapshots turned off; the **Addon/Collection page** stories show the page with fixed data, including its read-only state. Stories that exist for the browser checks (**Addon/Story frame › Many**, **Animated target**) have `chromatic: { disableSnapshot: true }`.
- **Animations.** Chromatic pauses CSS animations on their last frame, so spinners in loading stories are stable.
- **Framed stories.** A story on a collection page reports its progress to the page around it, which can end a capture before the page's own play function does. [`.storybook/preview-head.html`](.storybook/preview-head.html) stops that in Chromatic.

The published Storybook for `main` is at the link in the badge above. Each branch gets its own at `https://<branch>--6b084d0ac639954a18641c7a.chromatic.com`.

## Releasing

**Merging a pull request that changes the `version` in `package.json` releases it.** [`.github/workflows/release.yml`](.github/workflows/release.yml) publishes the version to npm, tags the commit `v<version>` and creates the GitHub release with the notes from `CHANGELOG.md`. Merges that leave the version alone publish nothing. It uses [npm trusted publishing](https://docs.npmjs.com/trusted-publishers): GitHub Actions proves its identity to npm with a short-lived OIDC token, so no npm token is stored in the repository or its secrets.

The workflow runs twice for a release, and never for pull requests:

1. **On `main`**, after every merge. It asks the npm registry whether the version in `package.json` is already published (a 404 means no; any other failure to get an answer stops the run, so a registry outage is never read as either answer) and stops there if it is, or if the tag `v<version>` already exists. Otherwise it checks that `CHANGELOG.md` has a dated entry for the version, runs `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` and `npm publish --dry-run`, creates the tag and starts the workflow on it. If a check fails, there is no tag and nothing is published: merge a fix, and the next run releases the version.
2. **On the tag.** It fails at once unless the tag is exactly `v` + the `version` in `package.json`. It runs the same checks, builds again and runs `npm publish --provenance` with npm 11.21.3 in the GitHub environment `npm`, then creates the GitHub release. If this run fails, re-run its failed jobs from the **Actions** tab.

Publishing runs on the tag because the `npm` environment accepts only `v*` tags. The first run has to start the second itself: GitHub starts no workflow for a tag that a workflow pushed with its own token.

No job uses a dependency cache: a cache shared with other workflow runs could change what gets published.

**Dist-tag rule:** a normal version (0.x included) is published under `latest`, npm's default, so `npm install storybook-addon-colab` installs it. A pre-release version (anything with a `-`, such as `1.0.0-rc.1`) is published under `next`. The workflow always passes the dist-tag with `--tag`; change the rule in its "Read the version" step. `package.json` sets no `publishConfig.tag`.

### What npm's documentation requires

From [Trusted publishing for npm packages](https://docs.npmjs.com/trusted-publishers), [`npm trust`](https://docs.npmjs.com/cli/v11/commands/npm-trust) and [Generating provenance statements](https://docs.npmjs.com/generating-provenance-statements), checked on 2026-11-25:

- **npm CLI 11.5.1 or later and Node 22.14.0 or later.** The workflow uses Node 24 and installs npm 11.21.3.
- **GitHub-hosted runners only.** Self-hosted runners are not supported.
- **`id-token: write`** on the publishing job, which lets it request the OIDC token ([GitHub's OIDC reference](https://docs.github.com/en/actions/reference/security/oidc)). Only the publish job gets it, with `contents: read`. The jobs that create the tag and the GitHub release can write to the repository, but can't publish to npm.
- **Provenance** is generated automatically for trusted publishing from GitHub Actions when both the repository and the package are public. (`--provenance` is passed as well; it is harmless.)
- **`repository.url` in `package.json` must match the GitHub repository** exactly.
- **The trusted publisher names the workflow file name (`release.yml`), the repository (`winkerVSbecks/addon-colab`) and, optionally, an environment (`npm`).** "All fields are case-sensitive and must be exact." npm does not check them when you save; a mistake shows up as an authentication error when publishing. A connection can't be edited, only deleted and recreated.
- **A new trusted publisher expires if it is not used within 2 days**: "A newly created trusted publisher configuration must complete its first successful publish within 2 days." Otherwise it must be deleted and recreated. So add it only when the release it will publish is ready.
- **The package must already exist on npm** before a trusted publisher can be added to it. 0.1.0 was published by hand for that reason; every later version is published by the workflow.

### Release checklist

The merge is the last point to stop a release. Before merging a release pull request, run the full [CoLab canvas release checklist](docs/qa/canvas-regression-checklist.md) and attach its evidence record. Add a durable reproduction for every regression before closing it.

0.1.0 is on npm (published by hand, so both `latest` and `next` point at it). For 0.2.0 and every release after it:

1. **Check the `npm` environment on GitHub**: repository **Settings → Environments → `npm`**, with the deployment tag rule `v*`. A **required reviewer** is optional: with one, each release waits for approval before it is published. Don't add a tag ruleset that stops GitHub Actions from creating `v*` tags.
2. **Set the version and changelog** on a branch: `version` in `package.json` and its entry in `CHANGELOG.md` (replace "Unreleased" with the date, and check the compare link at the bottom), and open a pull request.
3. **The first time only, and no more than 2 days before you merge the release, add the trusted publisher**: on npmjs.com open `storybook-addon-colab` → **Settings** → **Trusted publishing** → **GitHub Actions**, and enter organization or user `winkerVSbecks` (exactly this case), repository `addon-colab`, workflow filename `release.yml`, environment `npm`, and allow **npm publish**. Or, with npm 11.15.0 or later: `npm trust github storybook-addon-colab --file release.yml --repo winkerVSbecks/addon-colab --env npm --allow-publish`.
4. **Merge the pull request** when its checks have passed. To release by hand instead, push the tag from an up-to-date `main`: `git switch main && git pull && git tag v0.2.0 && git push origin v0.2.0`.
5. **Check the result**: `npm view storybook-addon-colab dist-tags` should show `latest: 0.2.0` (`next` stays on 0.1.0 until a pre-release is published; `npm dist-tag rm storybook-addon-colab next` removes it if you prefer), and the package page should show the provenance badge. A new version can take a few minutes to appear. If more than 2 days passed after step 3 without a successful publish, delete the trusted publisher and add it again, then re-run the failed jobs.
6. **After the first workflow publish has succeeded**, open the package's **Settings → Publishing access** and choose **Require two-factor authentication and disallow tokens**. Trusted publishing keeps working.

To lint the package before a release: `npx publint` and `npx @arethetypeswrong/cli --pack . --profile esm-only --exclude-entrypoints ./preset ./manager`. The addon is ESM-only, like Storybook 11, and the `preset` and `manager` entries are loaded by Storybook, not imported, so they ship without types.

## License

MIT
