import { BadRequestException } from '@nestjs/common';
import { BuilderPageType, DataFieldType } from '@prisma/client';
import { ApplicationCatalogValidatorService } from '@/modules/applications/services/application-catalog-validator.service';

describe('ApplicationCatalogValidatorService reserved identifiers', () => {
  const service = new ApplicationCatalogValidatorService();

  it('rejects landing internal page keys in application templates', () => {
    try {
      service.template({
        schemaVersion: 1,
        models: [
          {
            key: 'article',
            name: 'Article',
            pluralName: 'Articles',
            fields: [
              {
                key: 'title',
                label: 'Title',
                type: DataFieldType.TEXT,
              },
            ],
          },
        ],
        pages: [
          {
            key: 'landing_catalog_override',
            name: 'Catalog override',
            slug: 'catalog-override',
            type: BuilderPageType.CUSTOM,
            template: 'blank',
          },
        ],
      });
      throw new Error('Expected reserved template identifier rejection.');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(BadRequestException);
      if (!(error instanceof BadRequestException)) throw error;
      expect(error.getResponse()).toMatchObject({
        code: 'APPLICATION_CATALOG_INVALID',
      });
    }
  });
});
