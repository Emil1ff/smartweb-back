import { ReportsExportProvider } from '@/modules/capabilities/providers/reports-export.provider';

describe('ReportsExportProvider', () => {
  const registerProvider = jest.fn();
  const provider = new ReportsExportProvider({ registerProvider } as never);

  beforeEach(() => jest.clearAllMocks());

  it('registers itself and exposes a safe native manifest', () => {
    provider.onModuleInit();
    expect(registerProvider).toHaveBeenCalledWith(provider);
    expect(
      provider.manifest({
        applicationId: 'application-id',
        installationId: 'installation-id',
        actorId: 'actor-id',
        config: { defaultFormat: 'JSON', maxRows: 25 },
      }),
    ).toMatchObject({
      provider: 'smartweb.native.reports-export',
      formats: ['CSV', 'JSON'],
      defaultFormat: 'JSON',
      maxRows: 25,
      enforcesRecordPermissions: true,
    });
  });

  it('rejects unsupported format and unsafe row limits', () => {
    expect(
      provider.validateConfig({ defaultFormat: 'XLSX', maxRows: 1000 }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'CAPABILITY_CONFIG_FORMAT_INVALID',
        }),
        expect.objectContaining({
          code: 'CAPABILITY_CONFIG_MAX_ROWS_INVALID',
        }),
      ]),
    );
  });
});
