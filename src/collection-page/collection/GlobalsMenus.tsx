/**
 * The project's toolbar globals (theme, locale, …) in the collection toolbar, one menu each, as
 * Storybook's toolbar shows them (its `ToolbarMenuSelect`): the same `Select`, the same options (each
 * item's title and icon), the button's dynamic title and icon, the description as its name and tooltip,
 * and a `reset` item as the menu's reset option. See `globals.ts` for where the values come from and go.
 *
 * Storybook's toolbar lives in the manager and this page in the preview, so its component cannot be
 * mounted here; this one is built from the same parts. Keyboard shortcuts (`toolbar.shortcuts`) stay
 * with Storybook's toolbar.
 */
import React, { useMemo } from 'react';

import { Select } from 'storybook/internal/components';
import {
  AccessibilityIcon,
  BookIcon,
  BrowserIcon,
  CircleHollowIcon,
  CircleIcon,
  CogIcon,
  ComponentIcon,
  ContrastIcon,
  DocumentIcon,
  EyeIcon,
  FlagIcon,
  GlobeIcon,
  GridIcon,
  HeartIcon,
  LightningIcon,
  LocationIcon,
  MirrorIcon,
  MobileIcon,
  MoonIcon,
  PaintBrushIcon,
  PhotoIcon,
  SidebarIcon,
  StarIcon,
  SunIcon,
  TabletIcon,
  TransferIcon,
  UserIcon,
  UsersIcon,
  WrenchIcon,
} from '@storybook/icons';

import { type ToolbarGlobal, toolbarGlobalLabel } from './globals';

/**
 * The toolbar icon names most used by globals, by Storybook's names (`toolbar.icon: 'paintbrush'`). Not
 * all of Storybook's: importing every icon would put the whole icon set in the project's preview. A
 * global with another icon shows its title instead.
 */
const ICONS: Record<string, React.ComponentType> = {
  accessibility: AccessibilityIcon,
  book: BookIcon,
  browser: BrowserIcon,
  circle: CircleIcon,
  circlehollow: CircleHollowIcon,
  cog: CogIcon,
  component: ComponentIcon,
  contrast: ContrastIcon,
  document: DocumentIcon,
  eye: EyeIcon,
  flag: FlagIcon,
  globe: GlobeIcon,
  grid: GridIcon,
  heart: HeartIcon,
  lightning: LightningIcon,
  location: LocationIcon,
  mirror: MirrorIcon,
  mobile: MobileIcon,
  moon: MoonIcon,
  paintbrush: PaintBrushIcon,
  photo: PhotoIcon,
  sidebar: SidebarIcon,
  star: StarIcon,
  sun: SunIcon,
  tablet: TabletIcon,
  transfer: TransferIcon,
  user: UserIcon,
  users: UsersIcon,
  wrench: WrenchIcon,
};

function ToolbarIcon({ icon }: { icon: string | undefined }) {
  const Icon = icon ? ICONS[icon] : undefined;
  return Icon ? <Icon /> : null;
}

interface GlobalMenuProps {
  global: ToolbarGlobal;
  value: unknown;
  onChange: (id: string, value: string | undefined) => void;
  /** Wraps the button's text when it has an icon (e.g. to hide the text in a narrow toolbar). */
  label?: React.ComponentType<{ children: React.ReactNode }>;
}

export function GlobalMenu({ global, value, onChange, label: Label }: GlobalMenuProps) {
  const { icon, title, name } = toolbarGlobalLabel(global, value);
  const reset = global.items.find((item) => item.type === 'reset');
  const options = useMemo(
    () =>
      global.items
        .filter((item) => item.type !== 'reset')
        .map((item) => ({
          title: item.title,
          value: item.value,
          icon: !item.hideIcon && item.icon ? <ToolbarIcon icon={item.icon} /> : undefined,
          aside: item.right,
        })),
    [global.items],
  );
  // With neither a title nor an icon Storybook would show nothing; the global's name keeps it usable.
  const shownIcon = icon && ICONS[icon] ? <ToolbarIcon icon={icon} /> : undefined;
  const text = title ?? (shownIcon ? undefined : name);
  // The title is worked out here (`toolbarGlobalLabel`, dynamic as in Storybook) rather than by
  // `Select`, so it can be wrapped.
  const label = text && shownIcon && Label ? <Label>{text}</Label> : text;
  return (
    <Select
      // Remounted when the value changes elsewhere (another tab, Storybook's shortcuts): `defaultOptions`
      // is only read on mount.
      key={String(value)}
      size="small"
      padding="small"
      data-colab-global={global.id}
      defaultOptions={[value as string | undefined]}
      options={options}
      ariaLabel={name}
      tooltip={name}
      icon={shownIcon}
      showSelectedOptionTitle={false}
      {...(reset ? { resetLabel: reset.title, onReset: () => onChange(global.id, reset.value) } : {})}
      onSelect={(selected) =>
        onChange(global.id, selected === undefined || selected === null ? undefined : String(selected))
      }
    >
      {label}
    </Select>
  );
}

interface GlobalsMenusProps {
  globals: readonly ToolbarGlobal[];
  values: Record<string, unknown>;
  onChange: (id: string, value: string | undefined) => void;
  label?: GlobalMenuProps['label'];
}

/** One menu per toolbar global; nothing when the project has none. */
export function GlobalsMenus({ globals, values, onChange, label }: GlobalsMenusProps) {
  if (globals.length === 0) return null;
  return (
    <>
      {globals.map((global) => (
        <GlobalMenu key={global.id} global={global} value={values[global.id]} onChange={onChange} label={label} />
      ))}
    </>
  );
}
