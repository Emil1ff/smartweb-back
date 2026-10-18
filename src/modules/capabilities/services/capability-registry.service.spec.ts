import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

describe('CapabilityRegistryService', () => {
  let registry: CapabilityRegistryService;

  beforeEach(() => {
    registry = new CapabilityRegistryService({
      platformCapabilityPolicy: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as never);
  });

  it('keeps CORE and PLANNED catalog entries honest and non-installable', () => {
    const catalog = registry.catalog('en', {});
    const core = catalog.data.items.filter(
      ({ availability }) => availability === 'CORE',
    );
    const planned = catalog.data.items.filter(
      ({ availability }) => availability === 'PLANNED',
    );

    expect(core.length).toBeGreaterThan(0);
    expect(planned.length).toBeGreaterThan(0);
    expect([...core, ...planned]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          installable: false,
          providerRegistered: false,
        }),
      ]),
    );
    expect([...core, ...planned].every(({ installable }) => !installable)).toBe(
      true,
    );
    expect(catalog.data.policy).toEqual({
      coreFeaturesAreAlwaysEnabled: true,
      plannedFeaturesAreNotInstallable: true,
      providerRequiredForInstallation: true,
      platformPolicyCanDisableInstallable: true,
      rawSecretsAcceptedInConfig: false,
    });
  });

  it('treats Root-disabled AVAILABLE/BETA providers as non-installable', () => {
    registry.registerProvider({
      key: 'scheduling.appointments',
      version: 1,
      validateConfig: () => [],
    });
    expect(registry.definition('scheduling.appointments')).toMatchObject({
      installable: true,
      platformEnabled: true,
    });

    registry.setPlatformDisabled('scheduling.appointments', true);
    expect(registry.definition('scheduling.appointments')).toMatchObject({
      installable: false,
      platformEnabled: false,
      providerRegistered: true,
    });
  });

  it('does not let a provider registration make a PLANNED item installable', () => {
    expect(() =>
      registry.registerProvider({
        key: 'communication.video-calls',
        version: 1,
        validateConfig: () => [],
      }),
    ).toThrow(
      'Capability "communication.video-calls" is PLANNED and cannot register an installable provider.',
    );

    expect(registry.provider('communication.video-calls')).toBeUndefined();
    expect(registry.definition('communication.video-calls')).toMatchObject({
      availability: 'PLANNED',
      installable: false,
      providerRegistered: false,
    });
  });

  it('rejects unknown config keys and raw secrets recursively', () => {
    const definition = registry.definition('communication.video-calls');
    expect(definition).toBeDefined();
    if (!definition) throw new Error('Video capability definition is missing.');

    const issues = registry.validateConfig(definition, {
      allowAudioOnly: true,
      unsupported: true,
      relationshipPolicy: {
        apiToken: 'must-not-be-stored',
        nested: { private_key: 'must-not-be-stored' },
      },
    });

    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'config.unsupported',
          code: 'CAPABILITY_CONFIG_KEY_UNSUPPORTED',
        }),
        expect.objectContaining({
          path: 'config.relationshipPolicy.apiToken',
          code: 'CAPABILITY_RAW_SECRET_FORBIDDEN',
        }),
        expect.objectContaining({
          path: 'config.relationshipPolicy.nested.private_key',
          code: 'CAPABILITY_RAW_SECRET_FORBIDDEN',
        }),
      ]),
    );
  });

  it('accepts managed credential references but rejects oversized config', () => {
    const definition = registry.definition('automation.webhooks');
    expect(definition).toBeDefined();
    if (!definition)
      throw new Error('Webhook capability definition is missing.');

    const referenceIssues = registry.validateConfig(definition, {
      signingKeyReferenceId: 'credential-reference-id',
    });
    expect(referenceIssues).toEqual([]);

    const oversizedIssues = registry.validateConfig(definition, {
      retryPolicy: { metadata: 'x'.repeat(33_000) },
    });
    expect(oversizedIssues).toContainEqual(
      expect.objectContaining({
        path: 'config',
        code: 'CAPABILITY_CONFIG_TOO_LARGE',
      }),
    );
  });

  it('does not advertise or accept the retired care-relationship config key', () => {
    const definition = registry.definition('scheduling.appointments');
    expect(definition).toBeDefined();
    if (!definition)
      throw new Error('Appointment capability definition is missing.');

    expect(definition.configKeys).not.toContain('requireCareRelationship');
    expect(
      registry.validateConfig(definition, {
        timezone: 'UTC',
        slotMinutes: 30,
        cancellationWindowMinutes: 120,
        requireCareRelationship: true,
      }),
    ).toContainEqual(
      expect.objectContaining({
        path: 'config.requireCareRelationship',
        code: 'CAPABILITY_CONFIG_KEY_UNSUPPORTED',
      }),
    );
  });
});
