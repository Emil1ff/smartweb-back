import type { PublishingSnapshot } from '@/modules/publishing/services/publishing-compiler.service';

type RuntimeModel = PublishingSnapshot['models'][number];
type RuntimeSchemaSnapshot = Pick<PublishingSnapshot, 'models' | 'relations'>;

export function selectRuntimeSchema(
  snapshot: RuntimeSchemaSnapshot,
  boundModelIds: Iterable<string>,
  allowsModel: (model: RuntimeModel) => boolean = () => true,
) {
  const boundIds = new Set(boundModelIds);
  const allowedModels = snapshot.models.filter(allowsModel);
  const allowedModelIds = new Set(allowedModels.map(({ id }) => id));
  const relations = snapshot.relations.filter(
    ({ sourceModelId, targetModelId }) =>
      (boundIds.has(sourceModelId) || boundIds.has(targetModelId)) &&
      allowedModelIds.has(sourceModelId) &&
      allowedModelIds.has(targetModelId),
  );
  const selectedModelIds = new Set(
    [...boundIds].filter((modelId) => allowedModelIds.has(modelId)),
  );
  for (const relation of relations) {
    selectedModelIds.add(relation.sourceModelId);
    selectedModelIds.add(relation.targetModelId);
  }
  const relationKeys = new Map<string, Set<string>>();
  for (const relation of relations) {
    const sourceKeys =
      relationKeys.get(relation.sourceModelId) ?? new Set<string>();
    sourceKeys.add(relation.sourceKey);
    relationKeys.set(relation.sourceModelId, sourceKeys);
    const targetKeys =
      relationKeys.get(relation.targetModelId) ?? new Set<string>();
    targetKeys.add(relation.targetKey);
    relationKeys.set(relation.targetModelId, targetKeys);
  }
  return {
    models: allowedModels
      .filter(({ id }) => selectedModelIds.has(id))
      .map((model) => ({
        ...model,
        fields: model.fields.filter(
          ({ key }) => !relationKeys.get(model.id)?.has(key),
        ),
      })),
    relations,
  };
}
