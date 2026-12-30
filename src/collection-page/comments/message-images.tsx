/**
 * Images in comments, on the page: adding them to a message being written (a file picker, paste, or dropping
 * them on its box) and showing them on a saved one. What an image is and where it is kept: `comment-images.ts`.
 */
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { CrossIcon, PhotoIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import {
  type CommentImage,
  IMAGE_TYPES,
  type ImageInput,
  type ImageType,
  imageUrl,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_SIDE,
  MAX_IMAGES,
} from '../../comment-images';

/** An image on a message that is not sent yet. */
export interface DraftImage extends ImageInput {
  type: ImageType;
}

/** What the server takes. */
export const imageInputs = (images: readonly DraftImage[] | undefined): { images?: ImageInput[] } =>
  images?.length ? { images: images.map(({ data, width, height, name }) => ({ data, width, height, name })) } : {};

const dataUrl = ({ type, data }: DraftImage) => `data:${type};base64,${data}`;

const ACCEPT = Object.keys(IMAGE_TYPES).join(',');
const isImageType = (type: string): type is ImageType => Object.hasOwn(IMAGE_TYPES, type);

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('unreadable'));
    reader.readAsDataURL(blob);
  });
}

/**
 * A file as it will be sent. It is sent as it is when it is small enough, and otherwise scaled down. A photo
 * is always drawn again, which leaves out what the camera wrote in it, such as where it was taken: these
 * files are usually committed.
 */
export async function prepareImage(file: File): Promise<DraftImage> {
  const label = file.name || 'The image';
  if (!isImageType(file.type)) throw new Error(`${label} is not a PNG, JPEG, GIF or WebP image`);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`${label} can’t be read as an image`);
  }
  try {
    const name = file.name.trim().slice(0, 200) || undefined;
    const longest = Math.max(bitmap.width, bitmap.height);
    if (file.type !== 'image/jpeg' && longest <= MAX_IMAGE_SIDE && file.size <= MAX_IMAGE_BYTES)
      return { data: await toBase64(file), type: file.type, width: bitmap.width, height: bitmap.height, name };
    const attempts: [ImageType, number][] = [
      ...(file.type === 'image/jpeg' ? [] : [['image/png', 1] as [ImageType, number]]),
      ['image/jpeg', 1],
      ['image/jpeg', 0.6],
    ];
    for (const [type, scale] of attempts) {
      const ratio = Math.min(1, MAX_IMAGE_SIDE / longest) * scale;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      const context = canvas.getContext('2d');
      if (!context) break;
      if (type === 'image/jpeg') {
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
      if (blob && blob.size <= MAX_IMAGE_BYTES)
        return { data: await toBase64(blob), type, width: canvas.width, height: canvas.height, name };
    }
    throw new Error(`${label} is too large`);
  } finally {
    bitmap.close();
  }
}

const imageFiles = (transfer: DataTransfer | null) =>
  Array.from(transfer?.files ?? []).filter((file) => file.type.startsWith('image/'));

/** Adding images to one message box. Spread `box` on the box, `onPaste` on its text field, and show `picker`. */
export function useImagePicker({
  images = [],
  onChange,
  disabled = false,
}: {
  images?: readonly DraftImage[];
  onChange: (images: DraftImage[]) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string>();
  const latest = useRef({ images, onChange, disabled, mounted: true });
  Object.assign(latest.current, { images, onChange, disabled });
  useEffect(() => {
    const current = latest.current;
    current.mounted = true;
    return () => {
      current.mounted = false;
    };
  }, []);

  const add = async (files: readonly File[]) => {
    if (!files.length || disabled || reading) return;
    setReading(true);
    setError(undefined);
    const ready: DraftImage[] = [];
    let problem: string | undefined;
    for (const file of files.slice(0, MAX_IMAGES - images.length)) {
      try {
        ready.push(await prepareImage(file));
      } catch (reason) {
        problem = reason instanceof Error ? reason.message : String(reason);
      }
    }
    if (files.length > MAX_IMAGES - images.length) problem = `A comment can have up to ${MAX_IMAGES} images`;
    // The box can be gone by now, with its message sent or dropped.
    if (!latest.current.mounted) return;
    setReading(false);
    setError(problem);
    if (ready.length && !latest.current.disabled)
      latest.current.onChange([...latest.current.images, ...ready].slice(0, MAX_IMAGES));
  };

  return {
    reading,
    error,
    onPaste: (event: React.ClipboardEvent) => {
      const files = imageFiles(event.clipboardData);
      // Text copied from a document or a spreadsheet can bring a picture of itself.
      if (!files.length || event.clipboardData.getData('text/plain')) return;
      event.preventDefault();
      void add(files);
    },
    box: {
      onDragOver: (event: React.DragEvent) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
      },
      onDrop: (event: React.DragEvent) => {
        if (!event.dataTransfer.files.length) return;
        // Even when it is no image: the browser would leave the page to open the file.
        event.preventDefault();
        void add(Array.from(event.dataTransfer.files));
      },
    },
    picker: (
      <>
        <AttachButton
          type="button"
          aria-label="Add image"
          title="Add an image (or paste or drop one)"
          data-colab-add-image=""
          disabled={disabled || reading || images.length >= MAX_IMAGES}
          onClick={() => input.current?.click()}
        >
          <PhotoIcon size={14} />
        </AttachButton>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          data-colab-image-input=""
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            // So that the same file can be picked again.
            event.target.value = '';
            void add(files);
          }}
        />
      </>
    ),
    remove: (index: number) => {
      setError(undefined);
      onChange(images.filter((_, at) => at !== index));
    },
  };
}

const AttachButton = styled.button(({ theme }) => ({
  display: 'inline-flex',
  flex: 'none',
  alignItems: 'center',
  justifyContent: 'center',
  width: 28,
  height: 28,
  padding: 0,
  border: 0,
  borderRadius: 4,
  background: 'transparent',
  color: theme.textMutedColor,
  cursor: 'pointer',
  '&:hover:not(:disabled)': { background: theme.background.hoverable },
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -2 },
  '&:disabled': { opacity: 0.5, cursor: 'default' },
}));

const Strip = styled.ul(({ theme }) => ({
  display: 'flex',
  flex: '0 0 100%',
  flexWrap: 'wrap',
  gap: 8,
  margin: 0,
  padding: '8px 0 0',
  listStyle: 'none',
  '& li': { position: 'relative', width: 56, height: 56 },
  '& img': {
    display: 'block',
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    objectFit: 'cover',
    borderRadius: 4,
    border: `1px solid ${theme.appBorderColor}`,
  },
  // Wins over the boxes' own button styles.
  '&& button': {
    position: 'absolute',
    top: -6,
    right: -6,
    display: 'grid',
    placeItems: 'center',
    width: 20,
    height: 20,
    margin: 0,
    padding: 0,
    border: `1px solid ${theme.appBorderColor}`,
    borderRadius: '50%',
    background: theme.background.content,
    color: theme.color.defaultText,
    cursor: 'pointer',
  },
  '&& button:focus-visible': { outline: '2px solid #0069e0' },
}));

/** The images on the message being written, each with a button that takes it off. */
export function DraftImages({
  images,
  onRemove,
  disabled,
}: {
  images: readonly DraftImage[] | undefined;
  onRemove: (index: number) => void;
  disabled?: boolean;
}) {
  if (!images?.length) return null;
  return (
    <Strip aria-label="Images to send" data-colab-draft-images="">
      {images.map((image, index) => (
        <li key={index}>
          <img src={dataUrl(image)} alt={image.name ?? 'Image'} />
          {!disabled && (
            <button
              type="button"
              aria-label={`Remove ${image.name ?? 'image'}`}
              title="Remove"
              onClick={() => onRemove(index)}
            >
              <CrossIcon size={8} />
            </button>
          )}
        </li>
      ))}
    </Strip>
  );
}

/** Where a saved image is: set around the threads of one collection. */
const ImageUrl = createContext<(image: CommentImage) => string>(() => '');

export function ImagesIn({
  collectionId,
  urlOf,
  children,
}: {
  collectionId: string;
  /** Instead of the collection's own folder (stories). */
  urlOf?: (image: CommentImage) => string;
  children: React.ReactNode;
}) {
  return <ImageUrl.Provider value={urlOf ?? ((image) => imageUrl(collectionId, image))}>{children}</ImageUrl.Provider>;
}

const Shown = styled.div(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
  paddingTop: 6,
  '& a': { display: 'block', maxWidth: '100%', borderRadius: 4 },
  '& a:focus-visible': { outline: '2px solid #0069e0', outlineOffset: 2 },
  '& img': {
    display: 'block',
    boxSizing: 'border-box',
    width: 'auto',
    height: 'auto',
    maxWidth: '100%',
    maxHeight: 200,
    borderRadius: 4,
    border: `1px solid ${theme.appBorderColor}`,
  },
  '& small': { color: theme.textMutedColor, fontSize: theme.typography.size.s1 },
}));

function SavedImage({ image }: { image: CommentImage }) {
  const url = useContext(ImageUrl)(image);
  const [missing, setMissing] = useState(false);
  if (missing) return <small>{image.name ?? 'Image'} (file not found)</small>;
  return (
    <a href={url} target="_blank" rel="noreferrer" title={`Open ${image.name ?? 'image'} in a new tab`}>
      <img
        src={url}
        alt={image.name ?? 'Image'}
        width={image.width}
        height={image.height}
        loading="lazy"
        onError={() => setMissing(true)}
      />
    </a>
  );
}

/** A saved message's images; each opens full size in a new tab. */
export function MessageImages({ images }: { images: readonly CommentImage[] | undefined }) {
  if (!images?.length) return null;
  return (
    <Shown data-colab-message-images="">
      {images.map((image, index) => (
        <SavedImage key={index} image={image} />
      ))}
    </Shown>
  );
}
