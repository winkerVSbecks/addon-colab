/**
 * Storybook's globals on the collection page. Storybook's toolbar is hidden here (`src/manager/layout.ts`),
 * so the collection toolbar offers the project's toolbar globals instead (`GlobalsMenus`), and every story
 * frame loads with the globals the page has.
 *
 * - The toolbar globals are the project's `globalTypes` that have a `toolbar`, normalised as Storybook's
 *   own toolbar does (`normalizeToolbarArgTypes` in Storybook's `toolbar` module): plain string items
 *   become `{ value, title }`.
 * - Choosing one emits `UPDATE_GLOBALS` on the preview's channel, as Storybook's `useGlobals` does in a
 *   decorator: the preview updates its globals and tells the manager (which keeps them in its URL, so they
 *   are the same on every story), then renders the collection page again with them.
 * - A frame's nested preview gets the globals that differ from the project's `initialGlobals` in its
 *   `globals` URL parameter, built by Storybook's own `buildArgsParam`, as the manager builds it for its
 *   preview. A story or component that sets a global itself (`globals` in CSF) keeps its own value, as in
 *   Storybook. The viewport global is left out: each frame sets its own (`viewportGlobalsParam`).
 */
import { buildArgsParam } from 'storybook/internal/router';

/** One option in a toolbar global's menu. */
export interface ToolbarGlobalItem {
  /** Undefined only on a reset item without a value (it sets the global back to undefined). */
  value?: string;
  title: string;
  /** A Storybook toolbar icon name (`paintbrush`, `globe`, …). */
  icon?: string;
  hideIcon?: boolean;
  /** Shown at the end of the option, e.g. a flag. */
  right?: string;
  /** `reset` items are offered as the menu's reset option. */
  type?: 'reset' | 'item';
}

/** A global the toolbar can switch, from the project's `globalTypes`. */
export interface ToolbarGlobal {
  id: string;
  /** `globalTypes[id].name`. */
  name?: string;
  description?: string;
  /** The icon shown on the button, unless the selected item has one (and `preventDynamicIcon` is off). */
  icon?: string;
  /** Shown on the button, unless `dynamicTitle` shows the selected item's title. */
  title?: string;
  items: ToolbarGlobalItem[];
  dynamicTitle: boolean;
  preventDynamicIcon: boolean;
}

/** The globals the page passes around: the current values, the project's initial ones and its types. */
export interface CollectionGlobals {
  values: Record<string, unknown>;
  initial?: Record<string, unknown>;
  types?: Record<string, unknown>;
}

/** The viewport global is per frame (`src/viewports.ts`), never the page's. */
const PER_FRAME_GLOBALS = new Set(['viewport']);

type RawItem =
  | string
  | { value?: unknown; title?: unknown; icon?: unknown; hideIcon?: unknown; right?: unknown; type?: unknown };

function normaliseItem(raw: RawItem): ToolbarGlobalItem | null {
  if (typeof raw === 'string') return { value: raw, title: raw };
  if (!raw || typeof raw !== 'object') return null;
  const value = typeof raw.value === 'string' ? raw.value : undefined;
  // A reset item may have no value: it sets the global back to undefined.
  if (value === undefined && raw.type !== 'reset') return null;
  return {
    ...(value !== undefined ? { value } : {}),
    title: typeof raw.title === 'string' ? raw.title : (value ?? 'Untitled'),
    ...(typeof raw.icon === 'string' ? { icon: raw.icon } : {}),
    ...(raw.hideIcon === true ? { hideIcon: true } : {}),
    ...(typeof raw.right === 'string' ? { right: raw.right } : {}),
    ...(raw.type === 'reset' ? { type: 'reset' as const } : {}),
  };
}

/**
 * The project's globals that have a toolbar, in `globalTypes` order, as Storybook's toolbar shows them.
 * Types without a toolbar or with no items, and the viewport, are left out.
 */
export function toolbarGlobals(globalTypes: Record<string, unknown> | undefined): ToolbarGlobal[] {
  if (!globalTypes) return [];
  const result: ToolbarGlobal[] = [];
  for (const [id, type] of Object.entries(globalTypes)) {
    if (PER_FRAME_GLOBALS.has(id) || !type || typeof type !== 'object') continue;
    const { name, description, toolbar } = type as { name?: unknown; description?: unknown; toolbar?: unknown };
    if (!toolbar || typeof toolbar !== 'object') continue;
    const config = toolbar as {
      items?: unknown;
      icon?: unknown;
      title?: unknown;
      dynamicTitle?: unknown;
      preventDynamicIcon?: unknown;
    };
    const items = (Array.isArray(config.items) ? (config.items as RawItem[]) : [])
      .map(normaliseItem)
      .filter((item): item is ToolbarGlobalItem => item !== null);
    if (!items.some((item) => item.type !== 'reset')) continue;
    result.push({
      id,
      ...(typeof name === 'string' ? { name } : {}),
      ...(typeof description === 'string' ? { description } : {}),
      ...(typeof config.icon === 'string' ? { icon: config.icon } : {}),
      ...(typeof config.title === 'string' ? { title: config.title } : {}),
      items,
      dynamicTitle: config.dynamicTitle !== false,
      preventDynamicIcon: config.preventDynamicIcon === true,
    });
  }
  return result;
}

/** The selected item of a toolbar global, as Storybook's toolbar finds it (`getSelectedItem`). */
export function selectedItem(global: ToolbarGlobal, value: unknown): ToolbarGlobalItem | undefined {
  return global.items.find((item) => item.value === value && item.type !== 'reset');
}

/** What a toolbar global's button shows and is called, as in Storybook's toolbar. */
export function toolbarGlobalLabel(global: ToolbarGlobal, value: unknown) {
  const selected = selectedItem(global, value);
  const icon = (!global.preventDynamicIcon && selected?.icon) || global.icon;
  const title = (global.dynamicTitle && selected?.title) || global.title;
  const name = global.description || global.title || global.name || global.id;
  return { icon, title, name };
}

function withoutPerFrame(globals: Record<string, unknown> | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(globals ?? {}).filter(([key]) => !PER_FRAME_GLOBALS.has(key)));
}

/**
 * The `globals` URL parameter value (before URL encoding) for a story frame: the page's globals that
 * differ from the project's initial ones, e.g. `theme:dark;locale:fr`. Empty when none differ, so
 * frames keep their URLs (and do not reload) until a global is changed.
 */
export function frameGlobalsParam(globals: CollectionGlobals | undefined): string {
  if (!globals) return '';
  const param = buildArgsParam(withoutPerFrame(globals.initial), withoutPerFrame(globals.values));
  // `buildArgsParam` returns it ready for a URL (spaces as `+`); the frame URL encodes it again.
  return decodeURIComponent(param.replace(/\+/g, ' '));
}
