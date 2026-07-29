import { BadRequestException, Injectable } from '@nestjs/common';
import {
  BuilderPageType,
  DataFieldType,
  DataOwnershipMode,
} from '@prisma/client';
import { isReservedLandingPageKey } from '@/modules/builder/constants/reserved-identifiers.constants';

export type TemplateFieldDefinition = {
  key: string;
  label: string;
  type: DataFieldType;
  required?: boolean;
  unique?: boolean;
  indexed?: boolean;
  searchable?: boolean;
  sortable?: boolean;
};

export type TemplateModelDefinition = {
  key: string;
  name: string;
  pluralName: string;
  ownershipMode?: DataOwnershipMode;
  fields: TemplateFieldDefinition[];
};

export type TemplatePageDefinition = {
  key: string;
  name: string;
  slug: string;
  type: BuilderPageType;
  template: 'blank' | 'data-table' | 'crud-management' | 'analytics-overview';
  modelKey?: string;
};

export type ApplicationTemplateDefinition = {
  schemaVersion: 1;
  models: TemplateModelDefinition[];
  pages: TemplatePageDefinition[];
};

export type ApplicationThemeTokens = {
  colors: {
    primary: string;
    secondary: string;
    background: string;
    surface: string;
    text: string;
    muted: string;
    danger: string;
    success: string;
  };
  typography: {
    fontFamily: string;
    headingFontFamily: string;
    baseSize: number;
  };
  shape: { radius: number };
};

@Injectable()
export class ApplicationCatalogValidatorService {
  template(value: unknown): ApplicationTemplateDefinition {
    const definition = this.object(value, 'definition');
    this.keys(definition, ['schemaVersion', 'models', 'pages'], 'definition');
    if (definition.schemaVersion !== 1)
      this.invalid('Only application template schemaVersion 1 is supported.');
    if (!Array.isArray(definition.models) || definition.models.length > 20)
      this.invalid('Template models must be an array with at most 20 items.');
    if (!Array.isArray(definition.pages) || definition.pages.length > 30)
      this.invalid('Template pages must be an array with at most 30 items.');
    const modelKeys = new Set<string>();
    const reservedFields = new Set([
      'id',
      'created_at',
      'updated_at',
      'created_by',
      'owner_id',
      'version',
    ]);
    const models = definition.models.map((raw, modelIndex) => {
      const model = this.object(raw, `models[${modelIndex}]`);
      this.keys(
        model,
        ['key', 'name', 'pluralName', 'ownershipMode', 'fields'],
        `models[${modelIndex}]`,
      );
      const key = this.identifier(model.key, `models[${modelIndex}].key`);
      if (modelKeys.has(key))
        this.invalid(`Duplicate template model key: ${key}.`);
      modelKeys.add(key);
      if (
        !Array.isArray(model.fields) ||
        !model.fields.length ||
        model.fields.length > 100
      )
        this.invalid(`Template model ${key} must contain 1-100 fields.`);
      const fieldKeys = new Set<string>();
      const fields = model.fields.map((rawField, fieldIndex) => {
        const field = this.object(rawField, `${key}.fields[${fieldIndex}]`);
        this.keys(
          field,
          [
            'key',
            'label',
            'type',
            'required',
            'unique',
            'indexed',
            'searchable',
            'sortable',
          ],
          `${key}.fields[${fieldIndex}]`,
        );
        const fieldKey = this.identifier(
          field.key,
          `${key}.fields[${fieldIndex}].key`,
        );
        if (reservedFields.has(fieldKey))
          this.invalid(`Template field key ${key}.${fieldKey} is reserved.`);
        if (fieldKeys.has(fieldKey))
          this.invalid(`Duplicate field key ${key}.${fieldKey}.`);
        fieldKeys.add(fieldKey);
        if (!Object.values(DataFieldType).includes(field.type as DataFieldType))
          this.invalid(`Unsupported field type for ${key}.${fieldKey}.`);
        return {
          key: fieldKey,
          label: this.text(field.label, 120, `${key}.${fieldKey}.label`),
          type: field.type as DataFieldType,
          ...this.booleans(field, [
            'required',
            'unique',
            'indexed',
            'searchable',
            'sortable',
          ]),
        };
      });
      const ownershipMode =
        (model.ownershipMode as DataOwnershipMode | undefined) ??
        DataOwnershipMode.SHARED;
      if (!Object.values(DataOwnershipMode).includes(ownershipMode))
        this.invalid(`Unsupported ownershipMode for ${key}.`);
      return {
        key,
        name: this.text(model.name, 120, `${key}.name`),
        pluralName: this.text(model.pluralName, 120, `${key}.pluralName`),
        ownershipMode,
        fields,
      };
    });
    const pageKeys = new Set<string>();
    const slugs = new Set<string>();
    const reservedPages = new Set([
      'home',
      'system-profile',
      'system-notifications',
      'system-audit',
      'system-settings',
      'profile',
      'notifications',
      'audit',
      'settings',
    ]);
    const templates = [
      'blank',
      'data-table',
      'crud-management',
      'analytics-overview',
    ];
    const pages = definition.pages.map((raw, index) => {
      const page = this.object(raw, `pages[${index}]`);
      this.keys(
        page,
        ['key', 'name', 'slug', 'type', 'template', 'modelKey'],
        `pages[${index}]`,
      );
      const key = this.identifier(page.key, `pages[${index}].key`);
      const slug = this.identifier(page.slug, `pages[${index}].slug`, true);
      if (
        reservedPages.has(key) ||
        reservedPages.has(slug) ||
        isReservedLandingPageKey(key)
      )
        this.invalid(`Template page key or slug ${key}/${slug} is reserved.`);
      if (pageKeys.has(key) || slugs.has(slug))
        this.invalid(`Duplicate template page key or slug: ${key}/${slug}.`);
      pageKeys.add(key);
      slugs.add(slug);
      if (
        !Object.values(BuilderPageType).includes(page.type as BuilderPageType)
      )
        this.invalid(`Unsupported page type for ${key}.`);
      if (!templates.includes(page.template as string))
        this.invalid(`Unsupported page template for ${key}.`);
      const modelKey = page.modelKey as string | undefined;
      if (page.template !== 'blank' && (!modelKey || !modelKeys.has(modelKey)))
        this.invalid(`Page ${key} requires an existing modelKey.`);
      return {
        key,
        name: this.text(page.name, 120, `${key}.name`),
        slug,
        type: page.type as BuilderPageType,
        template: page.template as TemplatePageDefinition['template'],
        ...(modelKey ? { modelKey } : {}),
      };
    });
    return { schemaVersion: 1, models, pages };
  }

  theme(value: unknown): ApplicationThemeTokens {
    const tokens = this.object(value, 'tokens');
    this.keys(tokens, ['colors', 'typography', 'shape'], 'tokens');
    const colors = this.object(tokens.colors, 'tokens.colors');
    const colorKeys = [
      'primary',
      'secondary',
      'background',
      'surface',
      'text',
      'muted',
      'danger',
      'success',
    ] as const;
    this.exactKeys(colors, colorKeys, 'tokens.colors');
    const typography = this.object(tokens.typography, 'tokens.typography');
    this.exactKeys(
      typography,
      ['fontFamily', 'headingFontFamily', 'baseSize'],
      'tokens.typography',
    );
    const shape = this.object(tokens.shape, 'tokens.shape');
    this.exactKeys(shape, ['radius'], 'tokens.shape');
    const hex = /^#[0-9a-fA-F]{6}$/;
    const normalizedColors = Object.fromEntries(
      colorKeys.map((key) => {
        const value = this.text(colors[key], 7, `colors.${key}`);
        if (!hex.test(value))
          this.invalid(`Theme color ${key} must be #RRGGBB.`);
        return [key, value.toUpperCase()];
      }),
    ) as ApplicationThemeTokens['colors'];
    return {
      colors: normalizedColors,
      typography: {
        fontFamily: this.text(typography.fontFamily, 120, 'fontFamily'),
        headingFontFamily: this.text(
          typography.headingFontFamily,
          120,
          'headingFontFamily',
        ),
        baseSize: this.number(typography.baseSize, 12, 24, 'baseSize'),
      },
      shape: { radius: this.number(shape.radius, 0, 32, 'radius') },
    };
  }

  themeOverrides(value: unknown): Record<string, unknown> | undefined {
    if (value === undefined) return undefined;
    const input = this.object(value, 'theme');
    this.keys(input, ['colors', 'typography', 'shape'], 'theme');
    for (const [section, sectionValue] of Object.entries(input)) {
      const object = this.object(sectionValue, `theme.${section}`);
      const allowed =
        section === 'colors'
          ? [
              'primary',
              'secondary',
              'background',
              'surface',
              'text',
              'muted',
              'danger',
              'success',
            ]
          : section === 'typography'
            ? ['fontFamily', 'headingFontFamily', 'baseSize']
            : ['radius'];
      this.keys(object, allowed, `theme.${section}`);
    }
    return input;
  }

  private object(value: unknown, path: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      this.invalid(`${path} must be an object.`);
    return value as Record<string, unknown>;
  }

  private keys(
    value: Record<string, unknown>,
    allowed: readonly string[],
    path: string,
  ) {
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length)
      this.invalid(`${path} contains unsupported keys: ${unknown.join(', ')}.`);
  }

  private exactKeys(
    value: Record<string, unknown>,
    keys: readonly string[],
    path: string,
  ) {
    this.keys(value, keys, path);
    const missing = keys.filter((key) => value[key] === undefined);
    if (missing.length)
      this.invalid(`${path} is missing keys: ${missing.join(', ')}.`);
  }

  private identifier(value: unknown, path: string, hyphen = false) {
    const text = this.text(value, 80, path);
    const expression = hyphen
      ? /^[a-z0-9]+(?:-[a-z0-9]+)*$/
      : /^[a-z][a-z0-9_]*$/;
    if (!expression.test(text))
      this.invalid(`${path} has an invalid identifier.`);
    return text;
  }

  private text(value: unknown, max: number, path: string) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
      this.invalid(
        `${path} must be a non-empty string up to ${max} characters.`,
      );
    return value.trim();
  }

  private number(value: unknown, min: number, max: number, path: string) {
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < min ||
      value > max
    )
      this.invalid(`${path} must be between ${min} and ${max}.`);
    return value;
  }

  private booleans(value: Record<string, unknown>, keys: string[]) {
    return Object.fromEntries(
      keys
        .filter((key) => value[key] !== undefined)
        .map((key) => {
          if (typeof value[key] !== 'boolean')
            this.invalid(`${key} must be boolean.`);
          return [key, value[key]];
        }),
    );
  }

  private invalid(message: string): never {
    throw new BadRequestException({
      code: 'APPLICATION_CATALOG_INVALID',
      message,
    });
  }
}
