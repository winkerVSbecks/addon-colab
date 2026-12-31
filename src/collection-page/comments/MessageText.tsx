/**
 * A comment's text with its links, code and quotes. A link to a comment, a frame, a section, a collection or a story in this
 * Storybook reads as what it opens, and opens it here; any other opens in a new tab (`src/colab-links.ts`).
 */
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { BookmarkHollowIcon, CheckIcon, CommentIcon, LinkIcon, OutlineIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';
import { type ColabLink, linkParts, linkUrl } from '../../colab-links';
import { formatBlocks, inlineParts, unformatted } from '../../comment-format';

export interface LinkActions {
  /** What a link opens, in a few words; `missing`: it is no longer there. */
  describe: (link: ColabLink) => { label: string; missing?: boolean };
  /** Goes there without loading Storybook again. */
  open: (link: ColabLink) => void;
}

/** Without a provider, links are ordinary ones that say what kind of thing they open. */
const Links = createContext<LinkActions | null>(null);
export const LinkProvider = Links.Provider;

/** What a link opens, when nothing more is known about it. */
export function linkKind(link: ColabLink): string {
  if (link.threadId) return 'Comment';
  if (link.itemId) return 'Frame';
  if (link.sectionId) return 'Section';
  return link.collectionId ? 'Collection' : 'Story';
}

const MAX_LABEL = 48;
/** A comment as the label of a link to it: the start of its text, on one line. */
export function commentLabel(body: string): string {
  const line = unformatted(body)
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/\s+/g, ' ')
    .trim();
  return `“${line.length > MAX_LABEL ? `${line.slice(0, MAX_LABEL).trimEnd()}…` : line}”`;
}

const Anchor = styled.a(({ theme }) => ({
  color: theme.base === 'dark' ? '#91caff' : '#0062b8',
  textDecoration: 'underline',
  textUnderlineOffset: 2,
  overflowWrap: 'anywhere',
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: 1, borderRadius: 2 },
  '&[data-missing]': { color: 'var(--muted)', textDecoration: 'line-through' },
  '& svg': { width: 11, height: 11, marginRight: 3, verticalAlign: '-1px' },
}));

const kindIcon = (link: ColabLink) =>
  link.threadId ? <CommentIcon /> : link.sectionId ? <OutlineIcon /> : <BookmarkHollowIcon />;

const baseUrl = () => document.baseURI;

const Code = styled.code(({ theme }) => ({
  padding: '1px 4px',
  borderRadius: 3,
  border: `1px solid ${theme.appBorderColor}`,
  background: theme.base === 'dark' ? theme.background.hoverable : 'hsl(210 50% 98%)',
  color: 'inherit',
  fontFamily: theme.typography.fonts.mono,
  fontSize: '0.9em',
  overflowWrap: 'anywhere',
  '&[data-colab-code="block"]': {
    display: 'block',
    margin: '6px 0',
    padding: '6px 8px',
    maxHeight: 240,
    overflow: 'auto',
    whiteSpace: 'pre',
    overflowWrap: 'normal',
    '&:first-child': { marginTop: 0 },
    '&:last-child': { marginBottom: 0 },
  },
}));

const Quote = styled.span(({ theme }) => ({
  display: 'block',
  margin: '6px 0',
  paddingLeft: 8,
  borderLeft: `3px solid ${theme.appBorderColor}`,
  color: 'var(--muted)',
  '&:first-child': { marginTop: 0 },
  '&:last-child': { marginBottom: 0 },
}));

/** A comment's text with its links, `code` and quotes (`comment-format`). `plain`: only words, for text inside a button. */
export function MessageText({ text, plain = false }: { text: string; plain?: boolean }) {
  const blocks = formatBlocks(text);
  if (blocks.length === 1 && blocks[0]!.kind === 'text') return <Line text={text} plain={plain} />;
  return (
    <>
      {blocks.map((block, i) => {
        if (block.kind === 'text') return <Line key={i} text={block.text} plain={plain} />;
        if (block.kind === 'quote')
          return (
            <Quote key={i} role="blockquote" data-colab-quote="">
              <Line text={block.text} plain={plain} />
            </Quote>
          );
        if (plain) return <Code key={i}>{block.text}</Code>;
        return (
          // Focusable, so the keyboard can scroll it.
          <Code key={i} data-colab-code="block" tabIndex={0}>
            {block.text}
          </Code>
        );
      })}
    </>
  );
}

/** Text without quotes or code blocks: its links and `code`. */
function Line({ text, plain }: { text: string; plain: boolean }) {
  return (
    <>
      {inlineParts(text).map((part, i) =>
        typeof part === 'string' ? (
          <Linked key={i} text={part} plain={plain} />
        ) : (
          <Code key={i} data-colab-code="">
            {part.code}
          </Code>
        ),
      )}
    </>
  );
}

function Linked({ text, plain }: { text: string; plain: boolean }) {
  const links = useContext(Links);
  const base = baseUrl();
  const parts = linkParts(text, base);
  if (parts.length === 1 && typeof parts[0] === 'string') return <>{text}</>;
  return (
    <>
      {parts.map((part, i) => {
        if (typeof part === 'string') return part;
        const { url, link } = part;
        const { label, missing = false } = link ? (links?.describe(link) ?? { label: linkKind(link) }) : { label: url };
        // The icon stays with the first word when the label wraps.
        const [first] = label.split(' ', 1);
        const rest = label.slice(first!.length);
        if (plain) return <span key={i}>{label}</span>;
        if (!link)
          return (
            <Anchor key={i} href={url} target="_blank" rel="noopener noreferrer" data-colab-link="external">
              {url}
            </Anchor>
          );
        return (
          <Anchor
            key={i}
            href={linkUrl(link, base)}
            target="_top"
            title={
              missing ? `${linkKind(link)} no longer in the collection` : `Go to this ${linkKind(link).toLowerCase()}`
            }
            data-colab-link={linkKind(link).toLowerCase()}
            data-missing={missing ? '' : undefined}
            onClick={(event) => {
              // With a modifier the browser opens it in a new tab or window.
              if (!links || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              links.open(link);
            }}
          >
            <span style={{ whiteSpace: 'nowrap' }}>
              {kindIcon(link)}
              {first}
            </span>
            {rest}
          </Anchor>
        );
      })}
    </>
  );
}

/** A comment's text in words, for a label. */
export function useSpokenText(): (text: string) => string {
  const links = useContext(Links);
  return (text) =>
    linkParts(unformatted(text), baseUrl())
      .map((part) =>
        typeof part === 'string'
          ? part
          : part.link
            ? (links?.describe(part.link).label ?? linkKind(part.link))
            : part.url,
      )
      .join('');
}

/** Whether a text is more than words: links, which can't be in a button, or formatting. */
export const isRich = (text: string) =>
  unformatted(text) !== text || linkParts(text, baseUrl()).some((part) => typeof part !== 'string');

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard API on a plain-HTTP host, or it is not allowed: the browser's older copy.
    const active = document.activeElement;
    const field = document.createElement('textarea');
    field.value = text;
    field.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      if (active instanceof HTMLElement) active.focus({ preventScroll: true });
    }
  }
}

const COPIED_MS = 2000;

const CopyButton = styled.button(({ theme }) => ({
  display: 'inline-flex',
  flex: 'none',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: 24,
  height: 24,
  margin: 0,
  padding: 0,
  border: 0,
  borderRadius: 4,
  background: 'transparent',
  color: 'var(--muted)',
  cursor: 'pointer',
  '&:hover': { background: theme.base === 'dark' ? theme.background.hoverable : 'hsl(212 30% 95%)' },
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -2 },
}));

/** Copies a link, to paste in a comment or anywhere else. `what` it goes to is in its label: "this comment". */
export function CopyLink({
  url,
  what,
  size = 12,
  ...props
}: { url: string | (() => string); what: string; size?: number } & Omit<
  React.ComponentProps<typeof CopyButton>,
  'onClick' | 'children'
>) {
  const [state, setState] = useState<'copied' | 'failed' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const label =
    state === 'copied' ? 'Link copied' : state === 'failed' ? "Couldn't copy the link" : `Copy link to ${what}`;
  return (
    <CopyButton
      type="button"
      {...props}
      aria-label={label}
      title={label}
      data-colab-copy-link={state ?? ''}
      onClick={() => {
        void copyText(typeof url === 'string' ? url : url()).then((ok) => {
          setState(ok ? 'copied' : 'failed');
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setState(null), COPIED_MS);
        });
      }}
    >
      {state === 'copied' ? <CheckIcon size={size} /> : <LinkIcon size={size} />}
    </CopyButton>
  );
}
