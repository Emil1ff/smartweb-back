import { ApplicationSearchProvider } from '@/modules/capabilities/providers/application-search.provider';

describe('ApplicationSearchProvider', () => {
  const registerProvider = jest.fn();
  const provider = new ApplicationSearchProvider({ registerProvider } as never);

  beforeEach(() => jest.clearAllMocks());

  it('registers a native permission-aware search manifest', () => {
    provider.onModuleInit();
    expect(registerProvider).toHaveBeenCalledWith(provider);
    expect(
      provider.manifest({
        applicationId: 'application-id',
        installationId: 'installation-id',
        actorId: 'actor-id',
        config: { modelKeys: ['patients'], resultLimit: 7 },
      }),
    ).toMatchObject({
      provider: 'smartweb.native.application-search',
      modelKeys: ['patients'],
      resultLimit: 7,
      enforcesRecordPermissions: true,
    });
  });

  it('rejects unsafe model allow-lists and result limits', () => {
    expect(
      provider.validateConfig({
        modelKeys: ['Patients', 'Patients'],
        resultLimit: 100,
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'CAPABILITY_SEARCH_MODELS_INVALID' }),
        expect.objectContaining({ code: 'CAPABILITY_SEARCH_LIMIT_INVALID' }),
      ]),
    );
  });
});
