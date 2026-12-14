import { describe, expect, it } from 'vitest';
import { bulkTaskSchema, createTaskSchema, updateTaskSchema } from './schemas.ts';

const id = '01900000-0000-7000-8000-000000000001';
const item = { text: 'Review', done: false };
const validators = {
  create: (checklist: unknown) => createTaskSchema.safeParse({ listId: id, title: 'Brief', checklist }).success,
  update: (checklist: unknown) => updateTaskSchema.safeParse({ checklist }).success,
  bulk: (checklist: unknown) => bulkTaskSchema.safeParse({ ids: [id], set: { checklist } }).success,
};
for (const [name, accepts] of Object.entries(validators)) {
  describe(name + ' checklist', () => {
    it('accepts omission, explicit clearing and both upper bounds', () => {
      expect(accepts(undefined)).toBe(true);
      expect(accepts([])).toBe(true);
      expect(accepts(Array(200).fill({ text: 'a'.repeat(500), done: true }))).toBe(true);
    });
    it.each([
      { label: 'null', value: null },
      { label: 'non-array', value: item },
      { label: 'blank item', value: [item, { text: '  ', done: false }] },
      { label: 'missing completion state', value: [{ text: 'Review' }] },
      { label: 'non-boolean state', value: [{ text: 'Review', done: 'false' }] },
      { label: '501 characters', value: [{ text: 'a'.repeat(501), done: true }] },
      { label: '201 items', value: Array(201).fill(item) },
    ])('rejects $label', ({ value }) => expect(accepts(value)).toBe(false));
  });
}
