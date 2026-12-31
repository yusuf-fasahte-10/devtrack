import { z } from 'zod';

const uuidSchema = z.uuid({ error: 'Must be a valid UUID.' });

export const labelNameSchema = z
  .string()
  .trim()
  .min(1, 'Label name is required.')
  .max(40, 'Label name must be at most 40 characters.');

export const labelColorSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a 6-digit hex value like #RRGGBB.');

export const createLabelSchema = z
  .object({
    name: labelNameSchema,
    color: labelColorSchema,
  })
  .strict();

export const updateLabelSchema = z
  .object({
    name: labelNameSchema.optional(),
    color: labelColorSchema.optional(),
  })
  .strict();

export const labelIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export type CreateLabelInput = z.infer<typeof createLabelSchema>;
export type UpdateLabelInput = z.infer<typeof updateLabelSchema>;

export interface LabelDto {
  id: string;
  name: string;
  color: string;
  createdAt: string;
  updatedAt: string;
}
