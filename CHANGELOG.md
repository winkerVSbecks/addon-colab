# Changelog

All notable changes to `storybook-addon-colab` are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Releases are published under npm's default dist-tag, `latest`; only a pre-release version (one with a `-`, such as `1.0.0-rc.1`) goes to `next`.

## [Unreleased]

## [0.11.0] - 2026-12-31

### Added

- **Send threads to a coding agent from the page.** List agents in the addon's new `agents` option, by their id in the ACP registry (`'claude-acp'`) or as a command of your own, and each open thread gets an **Ask agent** button next to **Resolve**; **Send N to …** above the thread list sends every thread you wrote last in. The dev server starts the agent over the Agent Client Protocol and gives it the thread; the agent works in your project and replies in the thread. While it works, the thread shows what it is doing, asks you when the agent wants permission, and can stop it. **Chats** lists what the agent said and did in each thread it was sent. Each thread has its own chat with the agent; `agentChats: 'shared'` gives threads sent together one chat instead. Agents stay off when `core.allowedHosts` opens the dev server to other host names. Agents run only on a dev server that listens on your machine alone. See [Have Storybook run the agent](https://github.com/winkerVSbecks/addon-colab#have-storybook-run-the-agent). ([#135](https://github.com/winkerVSbecks/addon-colab/pull/135), [#136](https://github.com/winkerVSbecks/addon-colab/pull/136), [#138](https://github.com/winkerVSbecks/addon-colab/pull/138), [#139](https://github.com/winkerVSbecks/addon-colab/pull/139), [#140](https://github.com/winkerVSbecks/addon-colab/pull/140), [#141](https://github.com/winkerVSbecks/addon-colab/pull/141), [#142](https://github.com/winkerVSbecks/addon-colab/pull/142), [#143](https://github.com/winkerVSbecks/addon-colab/pull/143))
- **Agents reply with images.** Ask what something looks like in production, and your agent can answer with a screenshot: `reply_to_thread` and `start_thread` take up to four image files from the project or the temp folder of the computer Storybook runs on. See [Images in comments](https://github.com/winkerVSbecks/addon-colab#images-in-comments). ([#145](https://github.com/winkerVSbecks/addon-colab/pull/145))
- **Code and quotes in comments.** Text between backticks, blocks of code between lines of three backticks, and lines that start with `> ` are shown formatted, in your messages and your agent's. ([#145](https://github.com/winkerVSbecks/addon-colab/pull/145))
- **Arrange whole sections.** On a canvas with sections, **Arrange** puts the sections in a grid, in rows or side by side and leaves the stories inside them as they are. **Stories in each section**, in the same menu, lays out the stories inside them. See [Sections](https://github.com/winkerVSbecks/addon-colab#sections). ([#146](https://github.com/winkerVSbecks/addon-colab/pull/146))
- **Select several sections.** <kbd>Shift</kbd>-click their names, then drag one of them, or use the arrow keys, to move them all. ([#146](https://github.com/winkerVSbecks/addon-colab/pull/146))

### Changed

- **The canvas controls are in the middle**, at the bottom of the canvas, instead of in the corner. ([#146](https://github.com/winkerVSbecks/addon-colab/pull/146))
- **Zoom out to 2%.** The canvas stopped at 10%, which was too close to see several long pages at once. Zoom to fit goes as far too. ([#145](https://github.com/winkerVSbecks/addon-colab/pull/145))
- **Esc in a reply box goes back to the conversation** and keeps what you wrote. Press it again to close the thread. ([#145](https://github.com/winkerVSbecks/addon-colab/pull/145))
- **A clearer icon for the canvas background**, and the box for a new comment shows the sidebar's status mark next to **Agent listening**. ([#145](https://github.com/winkerVSbecks/addon-colab/pull/145))

### Fixed

- **Pinching over an open comment zooms the canvas.** It zoomed the whole page, and the comment with it. ([#145](https://github.com/winkerVSbecks/addon-colab/pull/145))
- **A collection opens at the right zoom.** Opened while Storybook was still starting, it kept the zoom of the story before it, with no toolbar to undo it. ([#144](https://github.com/winkerVSbecks/addon-colab/pull/144))

## [0.10.0] - 2026-12-30

### Added

- **Comments go straight to the agent.** Press <kbd>Enter</kbd> and a listening agent gets your comment at once. Threads show **Sent**, then **Picked up**, and the sidebar says whether an agent is listening. Claude Code can listen in the background with the new `colab-wait` hook command; other agents wait with the new `wait_for_comments` tool. See [Send comments straight to the agent](https://github.com/winkerVSbecks/addon-colab#send-comments-straight-to-the-agent). ([#129](https://github.com/winkerVSbecks/addon-colab/pull/129))
- **Batch.** Hold comments back while you review, then send them to the agent together. ([#129](https://github.com/winkerVSbecks/addon-colab/pull/129))
- **Images in comments.** Add up to four images to a comment or a reply with the image button, by pasting or by dropping them. They show in the thread, and your agent gets them when it reads it (`list_threads`, and a new tool, `view_thread_images`). They are files in an `images` folder beside your collections: commit it with them. Deployed Storybooks include them. See [Images in comments](https://github.com/winkerVSbecks/addon-colab#images-in-comments). ([#128](https://github.com/winkerVSbecks/addon-colab/pull/128))
- **Rename a story on the canvas.** **… → Rename** in a story's header gives that copy its own name, without changing it in Storybook. Comments use the name too, and agents see it as `canvasName`. ([#125](https://github.com/winkerVSbecks/addon-colab/pull/125))
- **Edit and delete your comments.** Point at one of your messages in an open thread for its buttons, on the canvas and in a story page's **Comments** tab. A changed message says "(edited)". Deleting the first comment deletes its thread, and asks first. Agent messages can't be changed or deleted. ([#131](https://github.com/winkerVSbecks/addon-colab/pull/131))
- **Link to a comment, a frame or a section.** **Copy link** is on an open thread, in a story's title bar and next to a section's name. Paste the link in a comment and it reads as what it points to, such as a story's name or the start of the comment, and opens it in place. The same link works in the address bar, a chat or a pull request. Links to stories and docs pages work too, and links to other sites open in a new tab. ([#131](https://github.com/winkerVSbecks/addon-colab/pull/131))
- **Add stories from composed Storybooks.** Drag a story from one of your Storybook's `refs` onto a collection, or use **Add to collection**. It runs live in its own frame. Comments, Pause and element inspection aren't available on these stories. See [Composed Storybooks](https://github.com/winkerVSbecks/addon-colab#composed-storybooks). ([#133](https://github.com/winkerVSbecks/addon-colab/pull/133))

### Changed

- **Open and remove a story from its … menu.** They replace the buttons in the story's header. ([#125](https://github.com/winkerVSbecks/addon-colab/pull/125))
- **An open thread keeps clear of its element.** Its box goes beside, below or above the element the thread is about instead of over it. When the element is too large for that, the box goes where it covers the least text and controls. ([#131](https://github.com/winkerVSbecks/addon-colab/pull/131))
- **Move an open thread.** Drag it by its header, or use the arrow keys on its grip. It stays where you put it while you pan and zoom. Double-click the header, or press <kbd>Enter</kbd> on the grip, to put it back. ([#131](https://github.com/winkerVSbecks/addon-colab/pull/131))
- **One highlight at a time in a tour.** The tour's highlight marks the element on its own, without a second outline from its pin or its frame. ([#131](https://github.com/winkerVSbecks/addon-colab/pull/131))
- **The agent can control the canvas without a flag.** `colab-guide` now works in any Storybook dev server that listens on `127.0.0.1` only, which is Storybook's default: `COLAB_GUIDANCE=1` and `--host 127.0.0.1` are no longer needed, and `COLAB_GUIDANCE` is ignored. The protections are the same: only programs run by your OS account from the project's directory can use it, only a tab at `http://127.0.0.1:<port>/` is guided, and it is never part of a static build. macOS and Linux only, as before. See [Guide the visible local Storybook](https://github.com/winkerVSbecks/addon-colab#guide-the-visible-local-storybook). ([#127](https://github.com/winkerVSbecks/addon-colab/pull/127))

### Fixed

- **The send button in a reply box is round again.** The text box squeezed it, so its circle was drawn as an oval. ([#126](https://github.com/winkerVSbecks/addon-colab/pull/126))
- **One button for the thread sidebar.** Its header repeated the toolbar's sidebar button right below it. The one next to **Comments** shows and hides the sidebar. ([#131](https://github.com/winkerVSbecks/addon-colab/pull/131))

## [0.9.0] - 2026-12-29

### Added

- **Pins while you use a story.** Press <kbd>Shift</kbd>+<kbd>C</kbd> to show pins without turning Comments on: the stories stay clickable, and clicking a pin opens its thread. Press it again to hide pins, also while commenting. The sidebar, the open thread and unsent text stay. See [Pins while you use a story](https://github.com/winkerVSbecks/addon-colab#pins-while-you-use-a-story). ([#123](https://github.com/winkerVSbecks/addon-colab/pull/123))
- **The agent controls the canvas.** With local guidance on, `colab-guide canvas` lets a coding agent read what the canvas shows, fit, pan and zoom, select stories, show or hide pins and the sidebar, open a thread, and plan a layout without saving it. Its camera moves don't replace the view you left, and it never turns comment mode on. See [Control the active collection](https://github.com/winkerVSbecks/addon-colab#control-the-active-collection). ([#123](https://github.com/winkerVSbecks/addon-colab/pull/123))
- **Screen readers announce the agent.** They hear when an agent starts on a story, what it says it is doing and when it is done. ([#123](https://github.com/winkerVSbecks/addon-colab/pull/123))

### Changed

- **The agent's icon keeps clear of comments.** It moves along the element or frame it is on to avoid pins and open threads, and drops its message where only the icon fits. See [See where the agent is working](https://github.com/winkerVSbecks/addon-colab#see-where-the-agent-is-working). ([#123](https://github.com/winkerVSbecks/addon-colab/pull/123))
- **A tour respects your pins.** If you hid pins with <kbd>Shift</kbd>+<kbd>C</kbd>, `colab-guide tour` fails with `pins hidden`. If you showed them, it leaves Comments off, so the stories stay clickable. ([#123](https://github.com/winkerVSbecks/addon-colab/pull/123))

### Fixed

- **A tour no longer blanks the collection page.** Taking you to a comment on a story where the agent's icon was showing could crash the page with "Maximum update depth exceeded". ([#123](https://github.com/winkerVSbecks/addon-colab/pull/123))

## [0.8.0] - 2026-12-24

### Added

- **Comments without the sidebar.** The collection toolbar has a button for the thread sidebar next to **Comments**. Close the sidebar and pins, comment mode and the open thread stay: read, reply, resolve and re-pin at the pin. <kbd>J</kbd> and <kbd>K</kbd> then go between the open threads that have pins. The choice is remembered in your browser for every collection. See [The thread sidebar](https://github.com/winkerVSbecks/addon-colab#the-thread-sidebar). ([#115](https://github.com/winkerVSbecks/addon-colab/pull/115))

### Changed

- **The sidebar's close button only closes the sidebar.** It used to turn Comments off too. Press **Comments**, <kbd>C</kbd> or <kbd>Esc</kbd> for that. ([#115](https://github.com/winkerVSbecks/addon-colab/pull/115))
- **The agent opens the thread it takes you to.** When a coding agent moves the canvas to a comment with local guidance (`colab-guide tour`, `tour-session` or `tour-mcp`), the thread now opens at its pin, with Comments turned on, instead of only outlining the pin. The move is confirmed once the thread is showing, and the tour's card keeps clear of it. A move is refused while you are typing a reply or have an unsent comment on the canvas. See [Walk through pinned comments](https://github.com/winkerVSbecks/addon-colab#walk-through-pinned-comments). ([#114](https://github.com/winkerVSbecks/addon-colab/pull/114))
- **The agent's icon is on the element it is changing.** It used to sit on the story's frame, out of sight on a page longer than the screen. Now it moves to the element the agent names (the new `selector` of `show_presence`) or is commenting on, or that its last edit to markup or CSS changed. When that element is out of view, the icon waits at the edge of the screen with an arrow. When the element isn't known, the icon stays in the part of the frame that is on screen. See [See where the agent is working](https://github.com/winkerVSbecks/addon-colab#see-where-the-agent-is-working). ([#117](https://github.com/winkerVSbecks/addon-colab/pull/117))

### Fixed

- **An agent can point at an element while Comments is on.** `show-collection` with an anchor, and staging a draft, failed with `not visible` because the comment layer was over the story. ([#114](https://github.com/winkerVSbecks/addon-colab/pull/114))
- **A viewport chosen on a story no longer shrinks collections.** Picking a mobile viewport in Storybook's toolbar also squeezed every collection page into it. Collections now always fill the preview. Your choice still applies to ordinary story pages, and each story on the canvas keeps its own width. ([#92](https://github.com/winkerVSbecks/addon-colab/pull/92))
- **A browser's own element picker lines up on a zoomed canvas.** With a picker such as **Ask for changes** in the ChatGPT or Codex browser, the highlight used the element's unzoomed size and position, so it could spill into the next story when zoomed out or stop short above 100%. It now fits the element once zooming stops, in live and paused stories. Resting the pointer on a story shown as an image loads the paused story, so the picker can reach its elements. Above 100%, highlights can still be off in stories that scroll or whose layout responds to the frame's size. ([#91](https://github.com/winkerVSbecks/addon-colab/pull/91))

## [0.7.0] - 2026-12-23

### Added

- **See where the agent is working.** While a coding agent changes a story's code, an agent icon shows on that story's frame on the canvas, with what it is doing. The dev server works it out from hot updates (an edit to `Button.tsx` shows on the Button stories), and agents can say it themselves with the new `show_presence` tool. See [See where the agent is working](https://github.com/winkerVSbecks/addon-colab#see-where-the-agent-is-working). ([#111](https://github.com/winkerVSbecks/addon-colab/pull/111))
- **Agents comment on what they changed.** The MCP instructions now ask the agent to leave a comment on every story it changed, and the new `list_uncommented_changes` tool lists those it missed. To make sure of it, add the package's `colab-comment-changes` skill and, in Claude Code, a hook that holds the agent's turn open once until it has commented. See [Have the agent comment on its changes](https://github.com/winkerVSbecks/addon-colab#have-the-agent-comment-on-its-changes). ([#111](https://github.com/winkerVSbecks/addon-colab/pull/111))
- **Named sections.** Group stories on the canvas under a name, such as "All the loading states". Select the stories and press <kbd>Shift</kbd>+<kbd>S</kbd>, or use **Section** in the collection toolbar, then type the name. A section is a box drawn around its stories: drag its name to move them together, drag a story in or out to change what is in it, double-click the name to rename it. **Arrange** keeps each section's stories together, and undo covers all of it. Sections are saved in the collection file (`sections`, and `sectionId` on each story); files without any are unchanged. Earlier versions of the addon ignore sections and drop them when they next save the file. See [Sections](https://github.com/winkerVSbecks/addon-colab#sections). ([#112](https://github.com/winkerVSbecks/addon-colab/pull/112))
- **Agents make sections.** `create_collection` and `add_stories` take a `section` name with each story, and the new `set_section` tool creates, renames, refills or removes a section. `get_collection` lists them. ([#112](https://github.com/winkerVSbecks/addon-colab/pull/112))
- **Comments on story pages.** A story's page has a **Comments** tab in the addon panel, with the threads about the story from every collection that has any, grouped by collection. Reply, resolve and reopen them there. Changes show on the collection's canvas without a reload, and the other way round. The collection file format is unchanged. See [Comments on a story page](https://github.com/winkerVSbecks/addon-colab#comments-on-a-story-page).
- **Start a thread from a story page.** Turn on picking with the toolbar's **Comment** tool, <kbd>C</kbd> or **New comment**, then click an element, or empty space for the whole story. The thread is saved in a collection that contains the story, so its pin is on the same element on the canvas. If the story is in several collections, you choose one, and the choice is remembered for the browser tab. If it is in none, sending the comment creates an **Inbox** collection (id `inbox`) if there is none and adds the story to it. Picking turns off after each saved comment. Dev server only.
- **Marks on the story.** While the Comments tab is showing, each open thread on an element has a numbered mark on that element, with a menu that opens the thread. A marked element does not take clicks while its mark shows; turn marks off with **Show marks**. A thread whose element is not on the page is listed as **Not found on this page**.
- **Re-pin a detached comment.** When a thread's element can no longer be identified (say its text changed because a comment asked for that), the expanded thread offers **Re-pin**, in the Comments tab of a story page and in the canvas's thread sidebar: click the element the comment is about now, and the thread's target is replaced. Its text, replies and status stay. On the canvas the sidebar marks such a thread **Not found in its story**, and only an element of the thread's own story can be picked. <kbd>Esc</kbd> gives up. Dev server only. ([#7](https://github.com/winkerVSbecks/addon-colab/issues/7))
- **Agents hear when a story page finds a pin detached.** A story page now reports whether each open thread's element is found, as the canvas does, so `list_threads` and `get_collection` give `location.match` (`matched`, `ambiguous` or `missing`) for threads looked at only on their story page. It reports whether or not the Comments tab is showing. On story pages and the canvas, an element that is found but takes no space (`display: none`) is now reported as `missing`, as the page already showed it detached (it used to be reported `matched`). ([#7](https://github.com/winkerVSbecks/addon-colab/issues/7))
- **Agents comment on any story.** `start_thread` takes a story id in place of an item id (`{ type: "story", storyId }`, or `{ type: "element", storyId, target: { selector } }`), and `collectionId` is then optional. Without it, the thread goes to the one collection that contains the story, or, when none does, to the Inbox collection, which is created and given the story as needed, as on a story page. A story in several collections needs `collectionId`: the page asks the person, so the agent is asked to choose too. ([#93](https://github.com/winkerVSbecks/addon-colab/issues/93))
- **Agents look up one story's threads.** `list_threads` takes `storyId`, for the threads about that story or an element in it, from every collection (or from `collectionId`), including those whose story was taken out of its collection. ([#93](https://github.com/winkerVSbecks/addon-colab/issues/93))
- **Read-only in static builds.** In a published Storybook, the Comments tab shows the published collections' threads and offers no way to add or change them.

### Changed

- **The whole discussion shows at its pin.** Opening a pin shows every comment and reply in a list that scrolls, with the thread's controls in view on short windows and zoomed-out canvases. The sidebar still lists all threads. ([#109](https://github.com/winkerVSbecks/addon-colab/pull/109))
- **<kbd>Enter</kbd> sends a comment or reply**, and <kbd>Shift</kbd>+<kbd>Enter</kbd> starts a new line. A failed send keeps the draft. ([#109](https://github.com/winkerVSbecks/addon-colab/pull/109))
- **<kbd>R</kbd> resolves the focused thread**, on its pin, its discussion or its row in the sidebar. Typing is left alone. ([#109](https://github.com/winkerVSbecks/addon-colab/pull/109))

### Fixed

- **Fewer blank stories while panning and zooming.** A story used to start loading only once it was in view, and never during a movement, so every pan or zoom out uncovered empty grey boxes. Stories up to one screen out of view now load while the canvas is still, after those in view. Loaded stories also stay loaded further away, up to three screens (the last twelve to leave, beyond one and a half screens), so panning back does not load them again. A long, fast pan into stories that have not loaded can still show grey boxes. This needs no image overviews. ([#110](https://github.com/winkerVSbecks/addon-colab/pull/110))
- **Stories panned far away always unload.** When the page was busy, the canvas could miss that a story had left the view, and kept it loaded for as long as it stayed away. ([#110](https://github.com/winkerVSbecks/addon-colab/pull/110))
- **Large collections keep receiving live code updates.** Each preview on the canvas opened its own connections to the dev server, so with more than about 30 previews the browser ran out of them and late stories missed edits. Previews now share connections. An edit also keeps the comment you are typing open. Set the addon option `sharePreviewSockets: false` to go back to separate connections. ([#108](https://github.com/winkerVSbecks/addon-colab/pull/108))
- **A quick undo after a redo is no longer lost.** Undo worked out what to save from what the page showed, which could briefly be an older version while a save was still on its way back. The undo then changed nothing and used up its step. Undo and redo now always save their own change. ([#106](https://github.com/winkerVSbecks/addon-colab/pull/106))
- **`colab-guide --help` lists each command's arguments.** With `COLAB_GUIDANCE=1`, `storybook tools colab-guide --help` printed "this schema could not be rendered" for every command. Storybook 11 renders a toolset's arguments only from valibot schemas, so the toolset's arguments and output are now defined with valibot (a new dependency), each with a description. What the commands accept is unchanged. ([#70](https://github.com/winkerVSbecks/addon-colab/issues/70))
- **Pins on rows with index-based test ids or ids stay on their row.** With ``data-testid={`delete-${i}`}`` or ``id={`edit-${i}`}``, removing a row above a pinned row used to move the pin to the next row's element, which then had the pinned id. A test id or id is now followed only when its element is not a look-alike in another row, so the pin stays on its row, and detaches if that row is gone. ([#6](https://github.com/winkerVSbecks/addon-colab/issues/6))
- **A tap on the empty canvas clears the selection on touch screens.** Since 0.6.0 a press on the canvas background draws a selection rectangle with a mouse or pen and pans with touch, so on a touch screen nothing cleared the selection. A touch tap that ends without moving now clears it, as a click does; a touch drag still pans. ([#72](https://github.com/winkerVSbecks/addon-colab/issues/72))
- **Pins on numbered groups no longer shift to the next group.** In a form with "Passenger 1", "Passenger 2", "Passenger 3", removing a group renumbers the rest, and a pin on a group below it used to move to the next group. A group number is now treated as a position: it identifies the pinned group only while the number of groups is unchanged, and the pin detaches otherwise. Labels whose numbers are their own ("Order 1234") still keep their pins. ([#6](https://github.com/winkerVSbecks/addon-colab/issues/6))
- **Canvas comment pins follow what a story really clips.** An element is now hidden only on the axis its box clips (it used to be clipped on both). A scroll or clip box no longer hides the pin of a fixed or absolutely positioned element drawn outside it, and inline boxes and `display: contents` boxes no longer hide pins, and an `svg`'s viewport now clips like a box. A press on the canvas also looks past Storybook's highlight layers to the element under them.
- **<kbd>Space</kbd>-drag and <kbd>C</kbd> work while Storybook's own UI has the keyboard.** After a click in the sidebar, on a freshly loaded page, or after a click on empty canvas (which leaves focus where it was), holding <kbd>Space</kbd> didn't pan and <kbd>C</kbd> didn't turn on comment mode. Both now work whenever the pointer is over the canvas. <kbd>C</kbd> also works with nothing focused. Typing in the sidebar's search, and keys pressed on a sidebar row with the pointer over the sidebar, are still left alone. ([#76](https://github.com/winkerVSbecks/addon-colab/issues/76), [#77](https://github.com/winkerVSbecks/addon-colab/issues/77))
- **The guided tour's card no longer covers what it points at.** The "Change 1 of 3" card always sat at the top centre of the canvas, over the title and content of a frame near the top. It now goes where it covers least, clear of the outlined element, its pin, the frame's header and the zoom controls wherever there is room, and moves if panning or zooming brings one of them under it. The card and the tour's outlines also use Storybook's theme colours and font, and follow the canvas background setting. ([#71](https://github.com/winkerVSbecks/addon-colab/issues/71))

## [0.6.0] - 2026-12-16

### Added

- **Select several stories.** <kbd>Shift</kbd>-click a story's title or its paused preview to add it to the selection or take it out, or drag on the empty canvas to select every story the rectangle touches (hold <kbd>Shift</kbd> to add to the selection). <kbd>Shift</kbd>+<kbd>2</kbd> zooms to the selected stories. <kbd>Esc</kbd> clears the selection. <kbd>Delete</kbd> and <kbd>Backspace</kbd> still remove a story only when it is the only one selected. ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **Comment on one story without turning Comments on.** Double-click a paused preview to inspect just that story: the comment box opens on what you double-clicked, ready to type, and the story stays paused. Or press <kbd>I</kbd> on a story's title to make it live and inspect it, so clicks pick elements to comment on while it plays. <kbd>Esc</kbd> ends inspection and leaves the story paused or live, as it was. ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62), [#63](https://github.com/winkerVSbecks/addon-colab/pull/63))
- **Hand tool.** Press <kbd>H</kbd> to pan by dragging anywhere on the canvas, stories included, and <kbd>V</kbd> to go back to selecting. ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **Local guidance (opt-in, macOS and Linux only).** Start Storybook with `COLAB_GUIDANCE=1` and `--host 127.0.0.1`, and a trusted program on the same machine can show a story or a collection in your open Storybook tab, point at a heading or element, or walk you through an ordered list of comment threads. It works through Storybook's attached tools CLI, a command line or a local stdio MCP client, not the addon's MCP endpoint. It is off by default and never part of a static build. See [Guide the visible local Storybook](https://github.com/winkerVSbecks/addon-colab#guide-the-visible-local-storybook). ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62), [#63](https://github.com/winkerVSbecks/addon-colab/pull/63))
- **Image overviews (opt-in, development only).** With `COLAB_OVERVIEW=1`, `--host 127.0.0.1` and an `overview` provider in the addon options, the canvas shows images of public, deterministic stories while the real ones load, and keeps the previous collection on screen until the next one has something to show (at most 1.4 seconds). In this mode a paused story also keeps its old preview during a code edit, labelled **Previous · Updating…**, until the new one is ready. Your project supplies the images. See [Image overviews for public fixtures](https://github.com/winkerVSbecks/addon-colab#image-overviews-for-public-fixtures). ([#63](https://github.com/winkerVSbecks/addon-colab/pull/63))
- **Park Live stories (opt-in, development only).** With `COLAB_PARK_LIVE=1` and `--host 127.0.0.1`, live stories and unsent comments are kept when you switch collections. Timers, animations and media in the hidden live stories pause until you return; workers and network activity don't. Each story kept this way uses memory. See [Park Live stories](https://github.com/winkerVSbecks/addon-colab#park-live-stories). ([#63](https://github.com/winkerVSbecks/addon-colab/pull/63))
- **`collectionA11y: 'document'` addon option.** In development, limits the accessibility addon's check on a collection page to the page itself instead of going into every story on it. Use it if those checks make quick switches between collections reload the preview, and check the stories on their own pages. ([#63](https://github.com/winkerVSbecks/addon-colab/pull/63))

### Changed

- **Dragging the empty canvas selects instead of panning.** It now draws a selection rectangle. To pan, hold <kbd>Space</kbd> and drag, drag with the middle mouse button, press <kbd>H</kbd> for the hand tool, or scroll. ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **The story header's button says what it does: Live or Pause.** It used to name the story's state. Now a paused story's button reads **Live** (press it to make the story live) and a live story's reads **Pause**. ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **Live and Open always show in a story's header.** They used to appear only on hover, selection or keyboard focus. ([#63](https://github.com/winkerVSbecks/addon-colab/pull/63))
- **Stories on the canvas load only once they are on screen, one at a time.** They used to start loading a little before they came into view, up to three at once. The story you are working with goes first. ([#63](https://github.com/winkerVSbecks/addon-colab/pull/63))
- **Opening a thread centres its pin.** Choosing a thread pinned to an element brings the pin to the middle of the canvas, at 100% zoom or closer, instead of fitting the whole story in view. A thread on a whole story still fits the story. ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **A story's grip shows only on keyboard focus.** Drag a story by its title bar, or <kbd>Tab</kbd> to the grip and use the arrow keys. ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **Clicking anywhere outside an empty comment box closes it**, including on a story or in Storybook's own UI. Clicking another element used to move the box there. A draft with text is still kept at its pin. ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **Back to <collection> comes first in Storybook's toolbar.** ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))

### Fixed

- **<kbd>Space</kbd>-drag and middle-drag pan over live stories too**, also while the story has keyboard focus. Typing in a live story's fields is left alone. ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **Stories keep their size while they reload.** A story you have already seen in the tab takes its last measured size until it is measured again, so its neighbours don't jump. ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **Switching between Live and Pause keeps the story's scroll position.** ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **The comment box stays visible when its pin is partly off the edge of the canvas.** ([#62](https://github.com/winkerVSbecks/addon-colab/pull/62))
- **Resize handles no longer cover the story next to them.** When stories are close together or the canvas is zoomed out, a handle uses only the free space between them. ([#63](https://github.com/winkerVSbecks/addon-colab/pull/63))

## [0.5.0] - 2026-12-08

**Warning: deployed Storybooks now include comment threads.** Publishing is on by default, so a static build (`storybook build`, Chromatic) includes every collection's comment threads, and the comment text becomes visible to anyone who can see the Storybook. To keep threads out, turn publishing off: `addons: [{ name: 'storybook-addon-colab', options: { publishCollections: false } }]`. ([#53](https://github.com/winkerVSbecks/addon-colab/pull/53))

### Added

- **Undo and redo on the canvas.** <kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes and <kbd>Shift</kbd>+<kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd> (or <kbd>Ctrl</kbd>+<kbd>Y</kbd>) redoes layout changes made on the collection page: moving a story, temporary widths, heights, corner drags, viewports chosen in a menu (including **Apply to all stories**), **Arrange** and removing a story. One gesture is one step: a corner drag undoes its width and height together, and undoing **Apply to all stories** also puts back the stories it moved out of each other's way. Undoing **Arrange** puts every story back where it was. Undo puts back only what that change changed, so edits made meanwhile by an agent or another tab stay. Typing in a field keeps its own undo. ([#46](https://github.com/winkerVSbecks/addon-colab/pull/46))
- **Collections in deployed Storybooks, read-only.** A static build (`storybook build`) now includes your collections, read from the collection files at build time, under **Collections** in the sidebar. You can pan, zoom, view and open stories and read threads; anything that would change the collection is hidden, and the page's toolbar says **Read-only**. Invalid collection files are left out with a warning, and collection pages have Chromatic snapshots turned off. Set the addon option `publishCollections: false` to leave collections out of static builds. The dev server is unchanged. ([#53](https://github.com/winkerVSbecks/addon-colab/pull/53))
- **Theme, locale and other toolbar globals on the collection page.** Storybook's toolbar is hidden on collection pages, so the collection toolbar now has a menu for each of your project's toolbar globals (`globalTypes` with a `toolbar`), before Arrange. The menus look and work like Storybook's, and they are there in read-only (deployed) Storybooks too. Choosing a value changes that global for the whole Storybook, and every story on the page reloads with it. A story that sets the global itself keeps its own value. In a narrow toolbar the menus show only their icons. Keyboard shortcuts for globals stay with Storybook's toolbar. ([#47](https://github.com/winkerVSbecks/addon-colab/pull/47))
- **Canvas background.** A paintbrush button in the canvas's zoom panel opens **Canvas background**: turn **Show dots** off to hide the dot grid, and pick the colour behind the stories: **Theme** (follows Storybook's theme, the default), **White**, **Light grey**, **Dark grey** or **Black**. On a fixed colour, story titles and the zoom panel switch to the light or dark theme that reads on it. The setting is yours: it is kept in this browser (localStorage) for every collection and shows in every open tab, and it is never written to the collection file, so teammates and agents keep their own. ([#43](https://github.com/winkerVSbecks/addon-colab/pull/43))
- **New collection… in Add to collection.** The toolbar's Add to collection menu can create a collection with the open story already in it, named after the story's component unless you rename it. A new project no longer has to make a collection from the Collections menu before adding its first story ([#26](https://github.com/winkerVSbecks/addon-colab/issues/26), [#41](https://github.com/winkerVSbecks/addon-colab/pull/41)).
- **Select and open stories by their title.** Click a story's title, or press <kbd>Enter</kbd> on it, to select it: it is outlined and the URL gets `&frame=<item id>`, so a link opens the collection with that story selected and in view. <kbd>Delete</kbd> or <kbd>Backspace</kbd> removes it, with **Undo**; <kbd>Esc</kbd> or a click on the canvas deselects. Double-click the title, or use the new **Open** button, to open the story; **Back to <collection>** in the toolbar returns with it selected. A story's header controls now show only on hover, when it is selected or when keyboard focus is in it; the thread count, a temporary width and **Live** always show, and touch screens show everything. Clicking a title used to do nothing, because the press was captured for a possible drag; now only a real drag captures it. ([#52](https://github.com/winkerVSbecks/addon-colab/pull/52), [#29](https://github.com/winkerVSbecks/addon-colab/issues/29), [#35](https://github.com/winkerVSbecks/addon-colab/issues/35), [#36](https://github.com/winkerVSbecks/addon-colab/issues/36))
- **Resize a story's height on the canvas.** Drag the handle on a story's bottom edge, or the corner handle to change width and height together. The story scrolls inside the height you set. The bottom edge snaps to other stories' edges and the height to the story's own height (**Fit**); <kbd>Alt</kbd>/<kbd>⌥</kbd> turns snapping off. The height is saved in the collection file (the item's new optional `height`), so it is still there after a reload; release at **Fit**, double-click the handle or press <kbd>Home</kbd> on it to remove it. The width stays temporary, as before. ([#45](https://github.com/winkerVSbecks/addon-colab/pull/45), [#27](https://github.com/winkerVSbecks/addon-colab/issues/27))

### Changed

- **Coming back to a collection is instant.** Open a story from a collection (or anywhere else) and go back, and the collection is as you left it: the stories that had rendered are still there, not loaded again, and the pan and zoom are unchanged. The last collection you opened stays loaded, hidden, while another story is shown, and follows changes to its file in the meantime; its keyboard shortcuts are off until you return. Opening a different collection replaces it. ([#49](https://github.com/winkerVSbecks/addon-colab/pull/49))
- **Stories move out of each other's way after a viewport change.** After **Apply to all stories**, or choosing a viewport in one story's menu, stories that would now overlap are pushed right or down, as far as they have to, keeping the arrangement and its gaps. Nothing moves left or up. While the stories reload at their new widths, positions are worked out from where they were before the change, so a story pushed only by its loading height goes back once that height settles. Moving or arranging stories yourself stops this. ([#48](https://github.com/winkerVSbecks/addon-colab/pull/48), [#39](https://github.com/winkerVSbecks/addon-colab/issues/39))

### Fixed

- **<kbd>⌘</kbd>/<kbd>Ctrl</kbd> + scroll zooms the canvas over a live story.** A live story takes the pointer, so the wheel went to the story and the canvas did not zoom. Now <kbd>⌘</kbd>/<kbd>Ctrl</kbd> + scroll, and a trackpad pinch, zoom the canvas around the pointer wherever it is. A plain scroll over a live story still scrolls the story. ([#42](https://github.com/winkerVSbecks/addon-colab/pull/42))
- **Paused stories stop JavaScript animations.** Storybook's freeze missed animation loops that hold the browser's timer functions from before it started, such as those of animation libraries imported from `.storybook/preview`, so paused stories kept the tab busy. The addon now drops their animation frames and timers once the story is paused, and pauses video, audio and SVG animations. Work in Web Workers is not stopped. **Element pickers work on paused stories too.** Tools that pick an element on the page to comment on (the ChatGPT app's, devtools' inspector) only found the story's frame, never its elements, unless the story was live. They now see into paused stories. Paused stories still don't respond to presses or typing, and their scripts don't see the pointer (CSS hover styles now show); the wheel still pans and zooms the canvas, and stories dragged from the sidebar still drop onto them. ([#51](https://github.com/winkerVSbecks/addon-colab/pull/51))
- **Full-page stories grew taller on every measurement.** A story that fills the viewport (`min-height: 100vh`) never shrank to its content, and in Storybook's default padded layout it grew by the body's padding each time it was measured, with no limit. Stories are now measured at their own height, not the frame's. ([#44](https://github.com/winkerVSbecks/addon-colab/pull/44), [#37](https://github.com/winkerVSbecks/addon-colab/issues/37))
- **A collection file saved in place no longer flashes as invalid.** Editors that save by truncating the file and then writing it could be read half-saved, and the collection page briefly showed an invalid-collection error. A file that can't be read is now reported invalid only once it has stayed the same for 500 ms. ([#57](https://github.com/winkerVSbecks/addon-colab/pull/57))

## [0.4.1] - 2026-12-05

### Changed

- **The story header's Live button says Paused.** It names the story's current state: **Paused** with the pause icon (the default), **Live** with the play icon. Its tooltip and accessible name say the state and what pressing does. It keeps its width when you toggle it. When stories load and what Live does are unchanged.

## [0.4.0] - 2026-12-05

### Added

- **Collection icons in the sidebar.** In Storybook's sidebar, the **Collections** row has the Category icon and each collection has the Grid icon, in the tree and in search results, with Storybook's own row colours in light and dark. Storybook has no option for a row's icon, so a stylesheet swaps it; if a Storybook update changes the sidebar's markup, the rows show Storybook's default icons again.
- **Open-thread count in the sidebar.** A collection with open threads shows how many after its name (99+ above 99), and none when it has none. It updates without a reload, and screen readers hear it with the name ("Design review, 2 open threads"). It uses `sidebar.renderLabel` and `sidebar.renderAriaLabel` and keeps any you set in `.storybook/manager`; a `setConfig({ sidebar })` that runs after the addon's `register` callback replaces them and removes the count. Search results show the icon but no count.
- **Shift moves a story along one axis.** Hold <kbd>Shift</kbd> while you drag a story and it moves only horizontally or only vertically, whichever way you have dragged further; the other coordinate stays where it started. Press or release Shift mid-drag and it takes effect at once. Snapping still works along the free axis, and <kbd>Alt</kbd>/<kbd>⌥</kbd> still turns it off.

### Changed

- **Icons in the addon's menus.** Collections listed in the collection menu, the **Collections** toolbar menu and **Add to collection**, and the "added to collection" notification, use the Grid icon, as in the sidebar. **Grid** in the **Arrange** menu now uses the alternate grid icon, as the **Arrange** button does, so the Grid icon means a collection.
- **Apply to all stories moves into each story's viewport menu.** The collection toolbar no longer has a viewport menu. Choose a viewport in any story's menu, then **Apply to all stories**: it saves that viewport as the collection's, clears every story's own choice and every temporary width, in one write. Stories that set a viewport in their story file keep it, and the menu says how many. The item is disabled while every story already renders at that viewport. **Apply Auto to all stories** removes the collection's viewport, and **Reset temporary widths** is in the same menu while a story has one. The file's `viewport` field and the agent tools don't change.

## [0.3.0] - 2026-12-05

Every collection is now a canvas. Grid, Rows and Columns are no longer views you switch between: they are ways to arrange the stories on the canvas, once, from the **Arrange** menu.

### Changed

- **One canvas for every collection.** The collection page always shows its stories at full size on a surface you pan and zoom, as the Canvas view did. A story you haven't placed is laid out in the collection's arrangement, in list order, below the placed ones. The Grid, Rows and Columns views are gone, and so are Grid's scaled-down cards and the sideways scrolling of Columns.
- **Arrange replaces the view menu.** **Arrange** in the collection toolbar offers **Grid** (wrapping rows), **Rows** (one story per row) and **Columns** (side by side). Choosing one moves every story into it in the order they read on the canvas (top to bottom, then left to right), saves that order as the collection's order, saves the arrangement and clears every position in one write, then zooms to fit. It is an action, not a mode: you can drag any story anywhere afterwards. A file saved with `"view": "canvas"` is laid out as a grid.
- **One Comments button.** **Comment** and **Threads** are now one **Comments** button with the open thread count. It shows the thread sidebar and turns on comment mode together, and turns both off. <kbd>C</kbd> does the same. <kbd>Esc</kbd> closes the open thread first, then turns Comments off. Opening a thread from a pin, or with <kbd>J</kbd>/<kbd>K</kbd>, turns Comments on. A collection page now starts with Comments off; the sidebar no longer remembers whether it was open.
- **Choosing a thread brings it into view.** Clicking a thread in the sidebar, or moving to one with <kbd>J</kbd>/<kbd>K</kbd>, pans and zooms the canvas so the thread's story fits beside the sidebar (never above 100%), and marks its pin with a ring. A thread on a whole story fits the story; a thread on the collection or on a removed story leaves the canvas where it is.
- **Storybook's toolbar is hidden on collection pages**, as the addons panel already was. It comes back when you open a story. Storybook's zoom is set to 100% when a collection opens and stays there: the canvas has its own zoom, so there is only one.
- **The collection menu.** The collection's name in the collection toolbar is now a menu: **Add stories…**, **Rename…**, **Delete…**, every other collection to switch to, and **New collection…**. **Add stories…** opens a dialog where you search the project's stories and add the ones you check to the end of the collection. The **Collections** menu and **Add to collection** stay in Storybook's toolbar on story pages.
- **Agent tools describe arrangements.** `update_collection { view }` now arranges the stories as the Arrange menu does: it puts the list in reading order (placed stories top to bottom, then left to right, then the others in list order), saves the arrangement and removes every story's position in the same write. Collection results report `arrangement` (`"grid"`, `"rows"` or `"columns"`). The `view` input still takes `"grid"`, `"rows"`, `"columns"` and `"canvas"` (laid out as a grid).
- **Default story width.** A story with no viewport is 480 pixels wide. Grid's 1280 × 800 desktop size and Rows' page width are gone with those views.

### Deprecated

- **`view` in agent tool results.** Collection results still include `view`, with the same value as `arrangement` (so a collection saved as `"canvas"` reports `"grid"`). Read `arrangement` instead; `view` will be removed from results in a later release. The `view` input of `create_collection` and `update_collection` is not deprecated.

### Added

- **Snapping.** A story you drag by its title bar snaps to the edges and centres of the stories around it, within 8 screen pixels at any zoom, and guide lines show what it lines up with. The width handle snaps to the left and right edges of other stories as well as to your viewports, with a guide line on the shared edge. Hold <kbd>Alt</kbd>/<kbd>⌥</kbd>, before or during a drag, to turn snapping off. Arrow-key moves and width steps don't snap.

### Removed

- **Reordering on the page.** Dragging a story by its grip, or using the arrow keys on it, now moves the story on the canvas; it no longer changes the collection's order. The order starts as the order stories were added in; **Arrange** saves the current reading order as the new order. Agents can still change it with `reorder_stories`.

## [0.2.1] - 2026-12-04

### Fixed

- **Grid shows viewport names again.** In 0.2.0 a story's viewport menu showed only its icon whenever its Grid card was under 400 pixels wide, so at common window sizes no Grid card named its viewport. The menu now goes by the story's own width, in every view: a Tablet or Desktop story names its viewport on any card, and only a story narrower than 400 pixels shows just the icon.
- **A reload clears temporary canvas widths.** A width set with a story's width handle on the Canvas view is now kept only while the page stays loaded (still across view switches). A reload or a new tab starts without any, so an old temporary width can no longer hide a viewport saved meanwhile by an agent or another tab. Widths 0.2.0 left in the tab's session storage are ignored and deleted. The canvas pan and zoom are still remembered for the tab.
- The toolbar viewport menu's note about stories that set a viewport in their story file no longer ends with "it." alone on its last line.

## [0.2.0] - 2026-12-03

What 0.1.0 called a canvas is now a **collection**: stories to review and discuss together, shown as a grid, as rows, as columns or on a canvas. The 0.1.0 board (free-size frames and drawing) and the Chrome 157 requirement are gone; "canvas" is now the name of one view of a collection. Install it with `npm install -D storybook-addon-colab`.

### Breaking: renamed from canvas to collection

There are no aliases for the old names, and older files are not upgraded.

- **Files from 0.1.0 and from 0.2.0 pre-releases cannot be opened. Recreate them.** The collection file is now `schemaVersion: 3`. A file written by an older version (`schemaVersion` 1 or 2, or a thread anchored to `{ "type": "canvas" }`) is listed as a broken collection with an error that names the file and says it was written by an older version. The addon never upgrades, overwrites or deletes it.
- **Move the folder.** Collections live in `.storybook/collections/`; `.storybook/canvases/` is no longer read. Move your files there (`git mv .storybook/canvases .storybook/collections`) and recreate them in the new format. The addon option `canvasDir` is now `collectionDir`.
- **New agent tool names.** `list_canvases`, `get_canvas`, `create_canvas` and `update_canvas` are now `list_collections`, `get_collection`, `create_collection` and `update_collection`. Every tool takes `collectionId` instead of `canvasId`; results say `collections`, `collectionId`, `alreadyInCollection` and `location.inCollection` (was `onCanvas`); a thread on the whole collection is `{ "type": "collection" }` (was `"canvas"`). Reconnect or restart your agent so it picks up the new tool list.
- **New URLs.** A collection's page is `?path=/story/colab-collection-<id>--collection` (was `colab-canvas-<id>--canvas`), under **Collections** in the sidebar. The toolbar menu is **Collections**, and **Add to collection** replaces **Add to canvas**.

### Added

- **The display name is CoLab** (was Colab Canvas), in Storybook's addon catalogue and as the MCP server's title. The package name, the `/colab/mcp` endpoint and every id stay the same.
- **Views: Grid, Rows and Columns.** Grid shows every story as an equal card, laid out at a desktop size and scaled to fit. Rows shows one story per row at full width and its own height. Columns shows stories side by side at full size, in one row that scrolls sideways. Switch views from the collection toolbar; the choice is saved in the collection file.
- **Canvas view.** Full-size stories on a surface you pan (drag the background, wheel, <kbd>Space</kbd>+drag) and zoom (pinch, <kbd>⌘</kbd>/<kbd>Ctrl</kbd>+wheel, the zoom panel in the canvas's bottom-right corner, fit and 100%; the collection toolbar is the same in every view). Move a story by its title bar or with the arrow keys on its grip; try it at another width with the handle on its right edge, which snaps to your viewports (hold <kbd>Alt</kbd> to drag freely; <kbd>Page Up</kbd>/<kbd>Page Down</kbd> jump to the next viewport). That width is temporary: it stays in your browser tab (across view switches and reloads, like pan and zoom), applies in the Canvas view only, is marked in the story's title bar with a reset button, and is never saved; a viewport menu saves a width and clears it (and so does a viewport an agent or another tab saves), and **Reset temporary widths** in the toolbar's viewport menu resets every story. A story is the same as in Rows or Columns: same frame, Live switch, note, menu and comment pins. Only positions are saved, and only when you move a story; panning, zooming and the width handle write nothing. In the Canvas view, Storybook's own zoom buttons are hidden and its zoom set to 100%, so there is one zoom. Agents switch to it with `update_collection { view: "canvas" }` and place stories with `set_story_positions`.
- **One iframe per story.** Each story renders in its own iframe, like on its own Storybook page, so global CSS and `100vh` behave as they do there. Stories are frozen (animations paused) until you turn on **Live** in a story's header, and only stories near the viewport are loaded.
- **Viewports.** Render every story at one of your project's Storybook viewports or at a custom width (the collection toolbar), or set one story apart (its header). A story that sets its own viewport keeps it. A choice in the toolbar menu applies to every story: it clears each story's own choice in the same write (only a viewport set in a story file still wins, and the menu says how many do). A story's header menu then sets that story apart again, marks it, and offers **Use collection viewport**. Agents get the same with `update_collection { viewport, applyToAll: true }`. Order of precedence: on the canvas, a temporary width from the width handle; then a viewport chosen for that story in the collection, then the story's own viewport, then the collection-wide setting, then the view's default size.
- **Threads.** Comment on an element inside a story, a whole story, or (from an agent) the collection as a whole. In comment mode (<kbd>C</kbd>) the element under the pointer is highlighted; click to start a thread on it, or press <kbd>Enter</kbd> or <kbd>Space</kbd> on a focused story to start one on the whole story. Threads have replies and are open or resolved.
- **Thread sidebar.** Lists every thread by story, with filters (Open, Waiting on me, Resolved, All) and counts. Opening a thread scrolls its story and element into view. <kbd>J</kbd>/<kbd>K</kbd> move to the next or previous open thread. Agent replies are marked, and threads waiting on you say "Agent replied", or "Agent asked" when the agent started the thread. The sidebar stays usable while you write a new comment, and the text you typed is kept.
- **Notes on stories.** Each story in a collection can have a short note (what to look at), shown in its header. Agents set them with `set_story_note`.
- **Collection description**, shown next to the collection name.
- **Reorder and remove.** Drag a story's grip, or use its arrow keys, to reorder. Remove a story from its header, with Undo. Drop a story from the sidebar where it should go.
- **Agent tools for building collections:** `find_stories`, `create_collection`, `add_stories`, `remove_story`, `set_story_note`, `set_story_viewport`, `reorder_stories`, `update_collection` and `set_story_positions`. Every result includes the collection link (`url`). Story ids are checked against Storybook's index, and viewport names against the project's viewport list.
- **Agent tools for threads:** `list_threads` (with `waitingOn` to find threads waiting on the agent or the user), `start_thread`, `reply_to_thread`, `resolve_thread` and `reopen_thread`. Each thread says who spoke last (`lastAuthor`) and who is expected to answer (`waitingOn`), and an element thread says whether the collection page found its element (`location.match`: matched, ambiguous with the number of matches, missing, or unchecked), so an agent whose selector matched several elements knows to use a more specific one.
- **A limit on message length:** a comment or reply is at most 10,000 characters, in the file, from the page and from the agent tools. The comment and reply boxes count characters near the limit and won't send past it (the text is kept); the agent tools return an error that says the limit.

### Changed

- **Collection file version 3.** Collections are an ordered list of stories (`items`) with a `view`, an optional `description` and `viewport`, and `threads`. It is the only version read; see **Breaking** above. Sizes and drawings are gone from the format; an item's optional `position` is its place in the Canvas view.
- **Agent tool names.** The 0.1.0 comment tools (`list_canvas_comments`, `add_canvas_comment`, `reply_to_canvas_comment`, `resolve_canvas_comment`, `reopen_canvas_comment`) are replaced by the thread tools above. Results use `itemId`, `stories` and `threadId` instead of frames and comments.
- **Storybook 11 stable.** The peer dependency is `storybook: ^11.0.0`; the addon is built and tested against 11.0.1.
- **Published under `latest`**, no longer under `next`.
- **Storybook's toolbar zoom** is shown on collection pages and zooms the stories; pins and highlights stay on their elements at any zoom, and the thread sidebar keeps its size. The Canvas view uses its own zoom instead.
- Saving a collection, or creating, renaming or deleting another one, no longer reloads the stories on an open collection page.

### Removed

- The free-form board: positions, resizing, pan and zoom, and the 0.1.0 renderer built on HTML-in-Canvas. The Chrome 157 requirement goes with it; collections work in any browser Storybook supports.
- Freehand drawing and the eraser.
- Undo and redo (<kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd>). Removing a story shows an **Undo** button instead.

### Known limitations

- Comment mode needs a pointer to pick an element; from the keyboard you can start a thread on a whole story only. Elements inside a shadow root or a nested iframe can't be picked.
- A comment pin can detach from its element when the element's text or accessible name changes and it has no test id or id, and in rare cases attach to an identical look-alike.
- People can't start a thread in the collection as a whole or edit a story's note from the page; agents can (`start_thread`, `set_story_note`), or edit the file.
- After a reorder, <kbd>Tab</kbd> follows the order stories were added in until the page reloads.
- The MCP endpoint has no authentication, like the rest of Storybook's dev server.

See the README for the full list.

## [0.1.0] - 2026-11-25

The first pre-release. Install it with `npm install -D storybook-addon-colab@next`.

### Added

- **Canvases.** A canvas is a board where you lay out live stories side by side. Create, rename, open and delete canvases from **Canvases** in Storybook's toolbar; each canvas is also a sidebar entry under **Canvases**, and its URL survives renames.
- **Live stories on the board.** Drag a story from the sidebar onto the board, or use **Add to canvas** while a story is open. Stories stay interactive. Move, resize and remove them; pan and zoom the board (10% to 400%), and zoom to fit.
- **Comments pinned to elements.** In comment mode, hovering highlights the element under the pointer and clicking pins a comment to it. You can also comment on a whole story or a spot on the board. Comments have replies and are open or resolved.
- **Drawing.** Freehand strokes in six colours and three widths, an eraser, and **Clear drawing**. Strokes stay aligned to the stories at any zoom.
- **Undo and redo** for removing stories, deleting comments, and drawing, erasing and clearing strokes.
- **MCP tools for coding agents.** While `storybook dev` runs, the addon serves an MCP endpoint at `/colab/mcp` on Storybook's own address. An agent can list canvases, read comments with each element's story id, story file, CSS selector, HTML, text and accessible role and name, add comments, reply, resolve and reopen. What the agent writes appears on an open canvas within a second or two.
- **Canvas files.** Each canvas is a JSON file in `.storybook/canvases/` (or the folder set with the `canvasDir` option), so canvases can be committed and reviewed. The format is documented in the README.

### Requirements

- Chrome 157 or later. The board uses [HTML-in-Canvas](https://github.com/WICG/html-in-canvas). Other browsers show a message instead of the board; the rest of Storybook works as usual.
- Storybook 11 (built and tested against `11.0.0-rc.0`) with React and Vite (`@storybook/react-vite`). Other frameworks and builders are untested.
- The dev server. A static build (`storybook build`) has no canvases and no MCP endpoint.
- Node 22.12 or later.

### Known limitations

- All stories on a canvas render in one page, so global CSS from one story affects the others and can affect the board's own controls.
- A comment pin can detach from its element when the element's text or accessible name changes and it has no test id or id, and in rare cases attach to an identical look-alike.
- The MCP endpoint has no authentication, like the rest of Storybook's dev server. Do not expose the dev server on a network you don't trust.
- Only one dev server should use a canvas folder at a time.
- Adding a comment and moving or resizing a story can't be undone. Commenting needs a pointer.

See [Known limitations](https://github.com/winkerVSbecks/addon-colab#known-limitations) and [How comment pins find their element](https://github.com/winkerVSbecks/addon-colab#how-comment-pins-find-their-element-and-when-they-dont) in the README for the full list.

[Unreleased]: https://github.com/winkerVSbecks/addon-colab/compare/v0.11.0...HEAD
[0.11.0]: https://github.com/winkerVSbecks/addon-colab/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/winkerVSbecks/addon-colab/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/winkerVSbecks/addon-colab/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/winkerVSbecks/addon-colab/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/winkerVSbecks/addon-colab/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/winkerVSbecks/addon-colab/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/winkerVSbecks/addon-colab/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/winkerVSbecks/addon-colab/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/winkerVSbecks/addon-colab/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/winkerVSbecks/addon-colab/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/winkerVSbecks/addon-colab/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/winkerVSbecks/addon-colab/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/winkerVSbecks/addon-colab/releases/tag/v0.1.0
