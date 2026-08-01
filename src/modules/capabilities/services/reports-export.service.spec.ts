import { ReportsExportService } from '@/modules/capabilities/services/reports-export.service';

describe('ReportsExportService', () => {
  const requireActive = jest.fn();
  const query = jest.fn();
  const service = new ReportsExportService(
    { requireActive } as never,
    { query } as never,
  );
  const actor = { id: 'actor-id' } as never;

  beforeEach(() => {
    jest.clearAllMocks();
    requireActive.mockResolvedValue({
      config: { defaultFormat: 'CSV', maxRows: 10 },
    });
    query.mockResolvedValue({
      data: {
        records: [
          { id: '1', name: 'Ada', note: 'Hello, "SmartWeb"' },
          { id: '2', name: 'Emil', note: null },
        ],
      },
    });
  });

  it('enforces runtime capability visibility and exports permission-scoped CSV', async () => {
    const result = await service.export('az', actor, 'application-id', {
      modelKey: 'patients',
      panelId: '00000000-0000-4000-8000-000000000001',
    });

    expect(requireActive).toHaveBeenCalledWith(
      actor,
      'application-id',
      'analytics.reports-export',
      { panelId: '00000000-0000-4000-8000-000000000001' },
    );
    expect(query).toHaveBeenCalledWith(
      'az',
      actor,
      'application-id',
      'patients',
      expect.objectContaining({ page: 1, limit: 10 }),
    );
    expect(result.data).toMatchObject({
      format: 'CSV',
      rowCount: 2,
      mimeType: 'text/csv; charset=utf-8',
    });
    expect(result.data?.content).toContain('"Hello, ""SmartWeb"""');
  });
});
