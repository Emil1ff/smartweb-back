import { BuilderComponentType } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';

describe('ComponentRegistryService', () => {
  const service = new ComponentRegistryService();

  it('exposes model-backed and presentational components explicitly', () => {
    const definitions = service.list();
    const presentational = definitions.filter(
      ({ dataSource }) => dataSource === 'NONE',
    );

    expect(presentational.map(({ type }) => type)).toEqual(
      expect.arrayContaining([
        BuilderComponentType.HERO,
        BuilderComponentType.TEXT,
        BuilderComponentType.IMAGE,
        BuilderComponentType.CTA,
        BuilderComponentType.FEATURES,
        BuilderComponentType.FAQ,
        BuilderComponentType.TESTIMONIALS,
        BuilderComponentType.CONTACT_FORM,
        BuilderComponentType.NAVBAR,
        BuilderComponentType.FOOTER,
      ]),
    );
    expect(presentational).toHaveLength(10);
    expect(
      definitions.filter(({ dataSource }) => dataSource === 'MODEL'),
    ).toHaveLength(4);
  });

  it('keeps registry versions fail-closed', () => {
    expect(() => service.resolve(BuilderComponentType.HERO, 2)).toThrow(
      BadRequestException,
    );
  });
});
