/**
 * Images in comments, as the page, the storage server and the agent tools share them. No Node APIs and no
 * runtime dependencies beyond zod, so it is safe to import anywhere.
 *
 * An image is a file next to its collection: `<collectionDir>/images/<collectionId>/<hash>.<ext>`. The
 * collection's JSON only names it (`images` on a thread or reply), so the JSON stays small and readable in a
 * diff: the whole of it is sent to every open page on each change.
 */
import { z } from 'zod';

/** Images on one message. */
export const MAX_IMAGES = 4;
/** One image file. In base64 it stays under the 5 MB that models take. */
export const MAX_IMAGE_BYTES = 3_500_000;
/** The page scales larger images down to this, in px, on the longer side. */
export const MAX_IMAGE_SIDE = 2000;

export const IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
} as const;
export type ImageType = keyof typeof IMAGE_TYPES;

/** A content hash and an extension. Nothing else is ever read or written, so a name can't lead elsewhere. */
export const IMAGE_FILE_PATTERN = /^[a-f0-9]{20}\.(png|jpg|gif|webp)$/;

export const imageTypeOf = (file: string): ImageType =>
  (Object.keys(IMAGE_TYPES) as ImageType[]).find((type) => file.endsWith(`.${IMAGE_TYPES[type]}`)) ?? 'image/png';

/** What a saved image may be, in px, on the longer side. */
export const MAX_FILE_SIDE = 20_000;

const side = z.number().int().min(1).max(MAX_FILE_SIDE);
/** What the picture was called on the person's computer: the alt text. */
const name = z.string().trim().min(1).max(200).optional();

/** An image on a saved message. */
export const commentImageSchema = z.object({
  file: z.string().regex(IMAGE_FILE_PATTERN, 'must be the name of a file in the images folder'),
  width: side,
  height: side,
  name,
});
export const commentImagesSchema = z.array(commentImageSchema).min(1).max(MAX_IMAGES);
export type CommentImage = z.infer<typeof commentImageSchema>;

/** An image on its way to the server: `data` is the file in base64. */
export const imageInputSchema = z.strictObject({
  data: z
    .string()
    .min(1)
    .max(Math.ceil(MAX_IMAGE_BYTES / 3) * 4),
  width: side,
  height: side,
  name,
});
export const imageInputsSchema = z.array(imageInputSchema).max(MAX_IMAGES);
export type ImageInput = z.infer<typeof imageInputSchema>;

/**
 * What a message with images and no words says. Never empty: an older version of the addon refuses a whole
 * collection file with an empty message in it.
 */
const IMAGE_ONLY = '[image]';

/** The text to save for what was typed. */
export const messageText = (text: string, images?: readonly unknown[]): string =>
  text.trim() || (images?.length ? IMAGE_ONLY : '');

/** Whether the pictures are the whole message. */
export const isImageOnly = (message: { body: string; images?: readonly unknown[] }): boolean =>
  !!message.images?.length && message.body === IMAGE_ONLY;

/** "2 images". */
export const imagesLabel = (count: number): string => (count === 1 ? '1 image' : `${count} images`);

/** A message in words, for where its pictures are not shown. */
export const messageWords = (message: { body: string; images?: readonly unknown[] }): string =>
  isImageOnly(message) ? imagesLabel(message.images!.length) : message.body;

/** Where images are served, on the dev server and in a static build alike. */
export const IMAGES_PATH = 'colab/images';

/** Relative: the manager and the preview are in the same folder, wherever that is deployed. */
export const imageUrl = (collectionId: string, { file }: Pick<CommentImage, 'file'>): string =>
  `./${IMAGES_PATH}/${collectionId}/${file}`;
