import { BadRequestException, Injectable } from '@nestjs/common';
import { BuilderComponentType } from '@prisma/client';

export type ComponentDefinition = {
  type: BuilderComponentType;
  version: number;
  label: string;
  description: string;
  dataSource: 'MODEL';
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
