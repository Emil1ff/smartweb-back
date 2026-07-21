import { BadRequestException, Injectable } from '@nestjs/common';
import { BuilderComponentType, BuilderPageType } from '@prisma/client';

export type PageTemplateDefinition = {
  key: string;
  version: number;
  name: string;
  description: string;
  pageType: BuilderPageType;
  requiresModel: boolean;
  componentTypes: BuilderComponentType[];
};

const TEMPLATES: PageTemplateDefinition[] = [
  {
    key: 'blank',
    version: 1,
    name: 'Blank page',
    description: 'An empty 12-column page ready for manual composition.',
    pageType: BuilderPageType.CUSTOM,
    requiresModel: false,
    componentTypes: [],
  },
  {
    key: 'data-table',
    version: 1,
    name: 'Data table',
    description: 'A searchable table connected to one data model.',
    pageType: BuilderPageType.DATA_TABLE,
    requiresModel: true,
    componentTypes: [BuilderComponentType.TABLE],
  },
  {
    key: 'crud-management',
    version: 1,
    name: 'CRUD management',
    description: 'A record table and create form arranged responsively.',
    pageType: BuilderPageType.DASHBOARD,
    requiresModel: true,
    componentTypes: [BuilderComponentType.TABLE, BuilderComponentType.FORM],
  },
  {
    key: 'analytics-overview',
    version: 1,
    name: 'Analytics overview',
    description: 'A record count statistic followed by a searchable table.',
    pageType: BuilderPageType.DASHBOARD,
    requiresModel: true,
    componentTypes: [
      BuilderComponentType.STATISTIC,
      BuilderComponentType.TABLE,
    ],
  },
];

@Injectable()
export class PageTemplateRegistryService {
  list() {
    return TEMPLATES;
  }

  resolve(key: string) {
    const template = TEMPLATES.find((item) => item.key === key);
    if (!template)
      throw new BadRequestException({
        code: 'PAGE_TEMPLATE_NOT_FOUND',
        message: 'The requested page template is not supported.',
      });
    return template;
  }
}
