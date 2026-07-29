import type { PublishingSnapshot } from '@/modules/publishing/services/publishing-compiler.service';
import { selectRuntimeSchema } from '@/modules/publishing/services/runtime-schema-selection';

describe('selectRuntimeSchema', () => {
  const snapshot = {
    models: [
      {
        id: 'parent',
        key: 'parent',
        fields: [{ key: 'children' }, { key: 'name' }],
      },
      {
        id: 'child',
        key: 'child',
        fields: [{ key: 'parent_id' }, { key: 'title' }],
      },
      { id: 'unrelated', key: 'unrelated', fields: [] },
    ],
    relations: [
      {
        id: 'parent-child',
        sourceModelId: 'parent',
        targetModelId: 'child',
        sourceKey: 'children',
        targetKey: 'parent_id',
      },
      {
        id: 'child-unrelated',
        sourceModelId: 'child',
        targetModelId: 'unrelated',
        sourceKey: 'unrelated_items',
        targetKey: 'child_id',
      },
    ],
  } as unknown as PublishingSnapshot;

  it('includes adjacent model descriptors needed by relation inputs', () => {
    const result = selectRuntimeSchema(snapshot, ['child']);

    expect(result.models.map(({ id }) => id)).toEqual([
      'parent',
      'child',
      'unrelated',
    ]);
    expect(result.relations.map(({ id }) => id)).toEqual([
      'parent-child',
      'child-unrelated',
    ]);
    expect(result.models.find(({ id }) => id === 'parent')?.fields).toEqual([
      { key: 'name' },
    ]);
    expect(result.models.find(({ id }) => id === 'child')?.fields).toEqual([
      { key: 'title' },
    ]);
  });

  it('does not expose a relation when its adjacent model is not allowed', () => {
    const result = selectRuntimeSchema(
      snapshot,
      ['child'],
      ({ id }) => id !== 'unrelated',
    );

    expect(result.models.map(({ id }) => id)).toEqual(['parent', 'child']);
    expect(result.relations.map(({ id }) => id)).toEqual(['parent-child']);
  });
});
