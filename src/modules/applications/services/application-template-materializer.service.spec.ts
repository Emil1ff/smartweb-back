import { BuilderPageType } from '@prisma/client';
import { ApplicationTemplateMaterializerService } from '@/modules/applications/services/application-template-materializer.service';

describe('ApplicationTemplateMaterializerService reserved identifiers', () => {
  it('fails closed before database mutation if validation was bypassed', async () => {
    const service = new ApplicationTemplateMaterializerService();
    const tx = {
      dataModel: { create: jest.fn() },
      builderPage: { create: jest.fn() },
    };

    await expect(
      service.materialize(tx as never, {
        applicationId: 'application-id',
        panelId: 'panel-id',
        actorId: 'actor-id',
        accessMode: 'SIMPLE',
        definition: {
          schemaVersion: 1,
          models: [],
          pages: [
            {
              key: 'landing_materializer_override',
              name: 'Materializer override',
              slug: 'materializer-override',
              type: BuilderPageType.CUSTOM,
              template: 'blank',
            },
          ],
        },
        pageOrderOffset: 0,
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_CATALOG_INVALID' },
    });
    expect(tx.dataModel.create).not.toHaveBeenCalled();
    expect(tx.builderPage.create).not.toHaveBeenCalled();
  });
});
