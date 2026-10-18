import type { Prisma } from '@prisma/client';
import type {
  PublishedCapabilityManifest,
  PublishedSchemaSnapshot,
  PublishedSnapshot,
  PublishedUiSnapshot,
} from '@/modules/publishing/services/publishing-compiler.service';

export function publishedUiSnapshot(
  value: Prisma.JsonValue | null | undefined,
): PublishedUiSnapshot | undefined {
  if (!jsonRecord(value)) return undefined;
  const candidate = value as unknown as PublishedUiSnapshot;
  if (
    candidate.formatVersion !== 1 ||
    !jsonRecord(candidate.content) ||
    !Array.isArray(candidate.content.panels) ||
    !Array.isArray(candidate.content.pages) ||
    candidate.content.panels.some(
      (panel) =>
        !jsonRecord(panel) ||
        (panel.audienceRoles !== undefined &&
          !Array.isArray(panel.audienceRoles)),
    ) ||
    candidate.content.pages.some(
      (page) => !jsonRecord(page) || !Array.isArray(page.components),
    )
  )
    return undefined;
  return candidate;
}

/**
 * Narrows a UI projection before public application metadata is exposed.
 * The id check prevents a valid release belonging to another application from
 * being used accidentally; the remaining checks make legacy/corrupt partial
 * projections fail closed instead of leaking live draft metadata as fallback.
 */
export function publishedApplicationUiSnapshot(
  value: Prisma.JsonValue | null | undefined,
  applicationId: string,
): PublishedUiSnapshot | undefined {
  const candidate = publishedUiSnapshot(value);
  if (!candidate) return undefined;
  const { content } = candidate;
  if (
    content.id !== applicationId ||
    typeof content.name !== 'string' ||
    typeof content.slug !== 'string' ||
    typeof content.defaultLanguage !== 'string' ||
    (content.theme !== null && !jsonRecord(content.theme))
  )
    return undefined;
  return candidate;
}

export function publishedSchemaSnapshot(
  value: Prisma.JsonValue | null | undefined,
): PublishedSchemaSnapshot | undefined {
  if (!jsonRecord(value)) return undefined;
  const candidate = value as unknown as PublishedSchemaSnapshot;
  if (
    candidate.formatVersion !== 1 ||
    !Array.isArray(candidate.models) ||
    !Array.isArray(candidate.relations) ||
    candidate.models.some(
      (model) => !jsonRecord(model) || !Array.isArray(model.fields),
    ) ||
    candidate.relations.some((relation) => !jsonRecord(relation))
  )
    return undefined;
  return candidate;
}

export function publishedCapabilityManifest(
  value: Prisma.JsonValue | null | undefined,
): PublishedCapabilityManifest | undefined {
  if (!jsonRecord(value)) return undefined;
  const candidate = value as unknown as PublishedCapabilityManifest;
  if (
    candidate.formatVersion !== 1 ||
    !Array.isArray(candidate.capabilities) ||
    candidate.capabilities.some(
      (capability) =>
        !jsonRecord(capability) ||
        !Array.isArray(capability.panelIds) ||
        !Array.isArray(capability.roleBindings),
    )
  )
    return undefined;
  return candidate;
}

export function hydratePublishedRelease(input: {
  uiSnapshot: Prisma.JsonValue;
  schemaSnapshot: Prisma.JsonValue;
  capabilityManifest: Prisma.JsonValue;
}): PublishedSnapshot | undefined {
  const ui = publishedUiSnapshot(input.uiSnapshot);
  const schema = publishedSchemaSnapshot(input.schemaSnapshot);
  const capabilities = publishedCapabilityManifest(input.capabilityManifest);
  if (!ui || !schema || !capabilities) return undefined;
  return {
    ...ui.content,
    models: schema.models,
    relations: schema.relations,
    capabilities: capabilities.capabilities,
  };
}

function jsonRecord(value: unknown): value is Record<string, Prisma.JsonValue> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
