import { z } from 'zod';

const heading = z
  .string()
  .max(160)
  .refine((s) => !!s.trim() && !/\p{Cc}/u.test(s));
const elementId = z
  .string()
  .max(100)
  .regex(/^[A-Za-z][\w-]*$/);
export const anchor = z.union([z.tuple([z.literal('heading'), heading]), z.tuple([z.literal('id'), elementId])]);

export type StoryAnchor = z.infer<typeof anchor>;
