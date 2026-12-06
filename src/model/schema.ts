import { z } from 'zod';
import { UUID_V4_PATTERN } from './ids';

const TagIdSchema = z
  .string()
  .regex(
    /^(none|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i,
  );

const ColorSchema = z.string().regex(/^#[0-9a-fA-F]{8}$/);

const ExtensionSchema = z.string().regex(/^[a-z0-9][a-z0-9+_-]*$/);

const PositionSchema = z.strictObject({
  line: z.number().int().min(1),
  column: z.number().int().min(1),
});

const RawRunSchema = z.strictObject({
  tag: z.string(),
  start: PositionSchema,
  end: PositionSchema,
});

const RawFileSchema = z.strictObject({
  runs: z.array(RawRunSchema),
});

const RawTagSchema = z.strictObject({
  id: TagIdSchema,
  meaning: z.string(),
  color: ColorSchema,
});

const RawPerspectiveSchema = z.strictObject({
  id: z.string().regex(UUID_V4_PATTERN),
  name: z.string(),
  tags: z.array(RawTagSchema),
  'allowed-tag-overlaps': z.array(z.tuple([z.string(), z.string()])),
  files: z.record(z.string(), RawFileSchema),
});

export const RawProjectSchema = z.strictObject({
  version: z.literal(1),
  'file-extensions': z.array(ExtensionSchema),
  perspectives: z.array(RawPerspectiveSchema),
});

export type RawProject = z.infer<typeof RawProjectSchema>;
export type RawPerspective = z.infer<typeof RawPerspectiveSchema>;
export type RawTag = z.infer<typeof RawTagSchema>;
export type RawFile = z.infer<typeof RawFileSchema>;
export type RawRun = z.infer<typeof RawRunSchema>;
export type RawPosition = z.infer<typeof PositionSchema>;

/** Render zod issues as one line with dotted paths. */
export function formatSchemaError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
      return `${path}: ${issue.message}`;
    })
    .join('; ');
}
