import { z } from 'zod';

export const FIELD_TYPES = ['text', 'number', 'date', 'dropdown', 'labels', 'person', 'checkbox', 'url'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const fieldOptionSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().min(1).max(80),
  color: z.string().max(20).optional(),
});
export type FieldOption = z.infer<typeof fieldOptionSchema>;

export const fieldConfigSchema = z.object({
  options: z.array(fieldOptionSchema).max(200).optional(),
});
export type FieldConfig = z.infer<typeof fieldConfigSchema>;

/** Validates a custom value for a field. Returns the cleaned value, or throws. */
export function validateFieldValue(type: FieldType, config: FieldConfig, value: unknown): unknown {
  if (value === null || value === undefined || value === '') return null;
  const optionIds = new Set((config.options ?? []).map((o) => o.id));
  switch (type) {
    case 'text':
      return z.string().max(5000).parse(value);
    case 'number':
      return z.number().finite().parse(value);
    case 'date':
      return z.iso.date().or(z.iso.datetime()).parse(value);
    case 'checkbox':
      return z.boolean().parse(value);
    case 'url':
      return z.url({ protocol: /^https?$/ }).max(2000).parse(value);
    case 'person':
      return z.array(z.uuid()).max(50).parse(value);
    case 'dropdown': {
      const v = z.string().parse(value);
      if (!optionIds.has(v)) throw new Error('Unknown option');
      return v;
    }
    case 'labels': {
      const v = z.array(z.string()).max(50).parse(value);
      if (v.some((x) => !optionIds.has(x))) throw new Error('Unknown option');
      return [...new Set(v)];
    }
  }
}
