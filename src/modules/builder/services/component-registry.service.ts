import { BadRequestException, Injectable } from '@nestjs/common';
import { BuilderComponentType } from '@prisma/client';

export type ComponentDefinition = {
  type: BuilderComponentType;
  version: number;
  label: string;
  description: string;
  dataSource: 'MODEL' | 'NONE';
  actions: string[];
  minimumSize: { width: number; height: number };
};

const DEFINITIONS: Record<BuilderComponentType, ComponentDefinition> = {
  [BuilderComponentType.TABLE]: {
    type: BuilderComponentType.TABLE,
    version: 1,
    label: 'Table',
    description: 'Paginated model records with typed columns and row actions.',
    dataSource: 'MODEL',
    actions: ['NAVIGATE', 'OPEN_DETAIL', 'OPEN_FORM', 'DELETE_RECORD'],
    minimumSize: { width: 4, height: 3 },
  },
  [BuilderComponentType.FORM]: {
    type: BuilderComponentType.FORM,
    version: 1,
    label: 'Form',
    description: 'Create or update a record using model field metadata.',
    dataSource: 'MODEL',
    actions: ['CREATE_RECORD', 'UPDATE_RECORD', 'NAVIGATE'],
    minimumSize: { width: 3, height: 3 },
  },
  [BuilderComponentType.DETAIL]: {
    type: BuilderComponentType.DETAIL,
    version: 1,
    label: 'Detail view',
    description: 'Read-only field view for one route-selected record.',
    dataSource: 'MODEL',
    actions: ['NAVIGATE', 'OPEN_FORM', 'DELETE_RECORD'],
    minimumSize: { width: 3, height: 2 },
  },
  [BuilderComponentType.STATISTIC]: {
    type: BuilderComponentType.STATISTIC,
    version: 1,
    label: 'Statistic',
    description: 'COUNT, SUM, AVG, MIN or MAX aggregation over model records.',
    dataSource: 'MODEL',
    actions: ['NAVIGATE'],
    minimumSize: { width: 2, height: 2 },
  },
  [BuilderComponentType.HERO]: {
    type: BuilderComponentType.HERO,
    version: 1,
    label: 'Hero',
    description:
      'Prominent landing-page introduction with imagery and navigation actions.',
    dataSource: 'NONE',
    actions: ['NAVIGATE'],
    minimumSize: { width: 6, height: 4 },
  },
  [BuilderComponentType.TEXT]: {
    type: BuilderComponentType.TEXT,
    version: 1,
    label: 'Text',
    description: 'Structured heading and body copy without a data model.',
    dataSource: 'NONE',
    actions: [],
    minimumSize: { width: 2, height: 1 },
  },
  [BuilderComponentType.IMAGE]: {
    type: BuilderComponentType.IMAGE,
    version: 1,
    label: 'Image',
    description: 'Responsive image with accessible alternative text.',
    dataSource: 'NONE',
    actions: ['NAVIGATE'],
    minimumSize: { width: 2, height: 2 },
  },
  [BuilderComponentType.CTA]: {
    type: BuilderComponentType.CTA,
    version: 1,
    label: 'Call to action',
    description: 'Focused landing-page message with one or two actions.',
    dataSource: 'NONE',
    actions: ['NAVIGATE'],
    minimumSize: { width: 4, height: 2 },
  },
  [BuilderComponentType.FEATURES]: {
    type: BuilderComponentType.FEATURES,
    version: 1,
    label: 'Features',
    description: 'A bounded collection of product or service benefits.',
    dataSource: 'NONE',
    actions: [],
    minimumSize: { width: 4, height: 3 },
  },
  [BuilderComponentType.FAQ]: {
    type: BuilderComponentType.FAQ,
    version: 1,
    label: 'FAQ',
    description: 'Frequently asked questions and their answers.',
    dataSource: 'NONE',
    actions: [],
    minimumSize: { width: 4, height: 3 },
  },
  [BuilderComponentType.TESTIMONIALS]: {
    type: BuilderComponentType.TESTIMONIALS,
    version: 1,
    label: 'Testimonials',
    description: 'Customer quotations with optional identity metadata.',
    dataSource: 'NONE',
    actions: [],
    minimumSize: { width: 4, height: 3 },
  },
  [BuilderComponentType.CONTACT_FORM]: {
    type: BuilderComponentType.CONTACT_FORM,
    version: 1,
    label: 'Contact form',
    description:
      'Presentational contact form definition without a model binding.',
    dataSource: 'NONE',
    actions: [],
    minimumSize: { width: 4, height: 4 },
  },
  [BuilderComponentType.NAVBAR]: {
    type: BuilderComponentType.NAVBAR,
    version: 1,
    label: 'Navigation bar',
    description: 'Landing-page brand and internal navigation.',
    dataSource: 'NONE',
    actions: ['NAVIGATE'],
    minimumSize: { width: 6, height: 1 },
  },
  [BuilderComponentType.FOOTER]: {
    type: BuilderComponentType.FOOTER,
    version: 1,
    label: 'Footer',
    description: 'Brand summary, internal links and legal copy.',
    dataSource: 'NONE',
    actions: ['NAVIGATE'],
    minimumSize: { width: 6, height: 2 },
  },
};

@Injectable()
export class ComponentRegistryService {
  list() {
    return Object.values(DEFINITIONS);
  }

  resolve(type: BuilderComponentType, version: number) {
    const definition = DEFINITIONS[type];
    if (!definition || definition.version !== version)
      throw new BadRequestException({
        code: 'COMPONENT_VERSION_UNSUPPORTED',
        message: `${type} component version ${version} is not supported.`,
      });
    return definition;
  }
}
