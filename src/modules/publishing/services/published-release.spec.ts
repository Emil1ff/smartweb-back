import {
  hydratePublishedRelease,
  publishedApplicationUiSnapshot,
  publishedCapabilityManifest,
  publishedSchemaSnapshot,
  publishedUiSnapshot,
} from '@/modules/publishing/services/published-release';

describe('published release projection guards', () => {
  it('hydrates only a complete versioned release boundary', () => {
    const release = {
      uiSnapshot: {
        formatVersion: 1,
        content: { id: 'application-id', panels: [], pages: [] },
      },
      schemaSnapshot: { formatVersion: 1, models: [], relations: [] },
      capabilityManifest: { formatVersion: 1, capabilities: [] },
    };

    expect(hydratePublishedRelease(release as never)).toMatchObject({
      id: 'application-id',
      panels: [],
      pages: [],
      models: [],
      relations: [],
      capabilities: [],
    });
  });

  it.each([
    [{ formatVersion: 1, content: { panels: [] } }, publishedUiSnapshot],
    [{ formatVersion: 1, models: [] }, publishedSchemaSnapshot],
    [{ formatVersion: 1 }, publishedCapabilityManifest],
  ] as const)('rejects a malformed release projection', (value, guard) => {
    expect(guard(value as never)).toBeUndefined();
  });

  it('rejects hydration when any projection is malformed', () => {
    expect(
      hydratePublishedRelease({
        uiSnapshot: {
          formatVersion: 1,
          content: { panels: [], pages: [] },
        },
        schemaSnapshot: { formatVersion: 1, models: [] },
        capabilityManifest: { formatVersion: 1, capabilities: [] },
      }),
    ).toBeUndefined();
  });

  it('requires release-pinned public metadata for the expected application', () => {
    const ui = {
      formatVersion: 1,
      content: {
        id: 'application-id',
        name: 'Published app',
        slug: 'published-app',
        defaultLanguage: 'az',
        theme: {},
        panels: [],
        pages: [],
      },
    };

    expect(publishedApplicationUiSnapshot(ui, 'application-id')).toEqual(ui);
    expect(
      publishedApplicationUiSnapshot(ui, 'another-application'),
    ).toBeUndefined();
    expect(
      publishedApplicationUiSnapshot(
        {
          ...ui,
          content: { ...ui.content, defaultLanguage: undefined },
        },
        'application-id',
      ),
    ).toBeUndefined();
  });
});
