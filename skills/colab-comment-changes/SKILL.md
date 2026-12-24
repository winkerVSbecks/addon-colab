---
name: colab-comment-changes
description: Leaves a CoLab comment on every story you changed, so someone who was not watching can see what is different. Use whenever you edit components, styles or stories in a project with a Storybook that has storybook-addon-colab, before you say the work is done, even when nobody asked for comments.
---

# Comment on what you changed

People review your work on a CoLab collection page, often long after you did it. A changed story with no comment looks the same as one you never touched. Use the `storybook-colab` MCP tools; if they are not available, say in your answer that the changes have no comments.

## While you work

1. Find the stories you are about to change with `find_stories`.
2. Call `show_presence` with their ids, `state: "working"` and a few words on what you are doing. For one story, if the invocation or feedback identifies a specific occurrence, include `anchorKind` and `anchor` together. Use `heading` with the exact unique accessible heading name or `id` with a stable HTML ID without `#` (up to 100 characters, starting with an ASCII letter and containing only ASCII letters, digits, underscores or hyphens). Omit both fields if unsupported. Never guess from a shared file. Only the browser verifies the location.
3. When you finish them, call `show_presence` with `state: "done"`. Repeat both anchor fields to retain the location. Omit them for general frame status.

## Before you finish

1. Call `list_uncommented_changes`. Add any story you know you changed that it misses: it does not see edits to widely shared files, such as a theme, or to stories that were not open in the browser.
2. Leave one comment for each changed component, not one for each story or edit:
   - An open thread asked for the change (`list_threads` with `waitingOn: "agent"`): `reply_to_thread`, then `resolve_thread` if it is done.
   - Otherwise: `start_thread` on the element that changed, or on the story when the whole of it did.
   - One change that reaches the whole collection, such as a new colour: one thread with `{ "type": "collection" }`.
3. Skip changes that cannot be seen in the story, such as a refactor, and changes that were not yours.

## What to write

One to three sentences: what looks or behaves differently, then why. Name anything you want the person to decide. Leave out file names and line numbers; the diff has those.

Good: "The error message now sits under the field instead of in a tooltip, so it stays visible while you fix the value. On mobile it wraps to two lines; is that all right?"

Poor: "Updated Field.tsx and field.css."
