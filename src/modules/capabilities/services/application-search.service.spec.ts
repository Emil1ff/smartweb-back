import { ForbiddenException } from '@nestjs/common';
import { ApplicationSearchService } from '@/modules/capabilities/services/application-search.service';

describe('ApplicationSearchService', () => {
  const requireActive = jest.fn();
  const query = jest.fn();
  const service = new ApplicationSearchService(
    { requireActive } as never,
    { query } as never,
  );
  const actor = { id: 'actor-id' } as never;

  beforeEach(() => {
    jest.clearAllMocks();
    requireActive.mockResolvedValue({
      config: { modelKeys: ['patients', 'appointments'], resultLimit: 5 },
    });
    query.mockImplementation(
      (_lang, _actor, _applicationId, modelKey: string) =>
        Promise.resolve({
          data: {
            records: [{ id: `${modelKey}-1`, name: 'Ada' }],
            pagination: { total: 1 },
          },
        }),
    );
  });

  it('searches every allowed model through the permission-aware record engine', async () => {
    const result = await service.search('az', actor, 'application-id', {
      query: 'ada',
      limit: 10,
      panelId: '00000000-0000-4000-8000-000000000001',
    });

    expect(requireActive).toHaveBeenCalledWith(
      actor,
      'application-id',
      'search.application-search',
      { panelId: '00000000-0000-4000-8000-000000000001' },
    );
    expect(query).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledWith(
      'az',
      actor,
      'application-id',
      'patients',
      expect.objectContaining({ search: 'ada', limit: 5, page: 1 }),
    );
    expect(result.data).toMatchObject({ modelCount: 2, resultCount: 2 });
  });

  it('does not let the caller escape the configured model allow-list', async () => {
    await expect(
      service.search('az', actor, 'application-id', {
        query: 'ada',
        modelKeys: ['billing'],
        limit: 10,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });

  it('hides models that the actor cannot view', async () => {
    query.mockImplementation(
      (_lang, _actor, _applicationId, modelKey: string) =>
        modelKey === 'appointments'
          ? Promise.reject(new ForbiddenException())
          : Promise.resolve({
              data: {
                records: [{ id: 'patient-1', name: 'Ada' }],
                pagination: { total: 1 },
              },
            }),
    );

    const result = await service.search('az', actor, 'application-id', {
      query: 'ada',
      limit: 10,
    });

    expect(result.data).toMatchObject({ modelCount: 1, resultCount: 1 });
    expect(result.data?.groups).toEqual([
      expect.objectContaining({ modelKey: 'patients' }),
    ]);
  });
});
