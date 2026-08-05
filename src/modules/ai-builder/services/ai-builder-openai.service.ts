import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiBuilderMessageRole } from '@prisma/client';
import {
  PlatformIntegrationsService,
  type AiRuntimeConfig,
} from '@/modules/integrations/services/platform-integrations.service';
import { PrismaService } from '@/database/prisma.service';

type ConversationMessage = {
  role: 'USER' | 'ASSISTANT';
  content: string;
};

export type AiBuilderModelResult = {
  assistantMessage: string;
  readyToPlan: boolean;
  requirementsSummary: string;
  plan: unknown;
  metadata: Record<string, unknown>;
};

@Injectable()
export class AiBuilderOpenAiService {
  constructor(
    private readonly integrations: PlatformIntegrationsService,
    private readonly prisma: PrismaService,
  ) {}

  async respond(input: {
    language: string;
    workspaceId: string;
    applicationName: string;
    existingModelCount: number;
    existingPageCount: number;
    messages: ConversationMessage[];
  }): Promise<AiBuilderModelResult> {
    const config = await this.integrations.ai();
    if (!config)
      throw new ServiceUnavailableException({
        code: 'AI_BUILDER_NOT_CONFIGURED',
        message: 'No AI provider integration is active.',
      });
    await this.enforceDailyLimit(input.workspaceId, config.dailyRequestLimit);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90_000);
    try {
      const response = await fetch(
        `${config.baseUrl}/${
          config.apiStyle === 'RESPONSES' ? 'responses' : 'chat/completions'
        }`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.apiKey}`,
            'content-type': 'application/json',
          },
          signal: controller.signal,
          body: JSON.stringify(this.requestBody(config, input)),
        },
      );
      if (!response.ok) {
        const details = (await response.text()).slice(0, 1000);
        throw new BadGatewayException({
          code: 'AI_PROVIDER_REQUEST_FAILED',
          message: `${config.provider} request failed with HTTP ${response.status}.`,
          details,
        });
      }
      const payload = (await response.json()) as Record<string, unknown>;
      const text = this.outputText(payload);
      let parsed: Omit<AiBuilderModelResult, 'metadata'>;
      try {
        parsed = JSON.parse(text) as Omit<AiBuilderModelResult, 'metadata'>;
      } catch {
        throw new BadGatewayException({
          code: 'AI_PROVIDER_RESPONSE_INVALID',
          message: 'The AI provider returned an invalid structured response.',
        });
      }
      if (
        typeof parsed.assistantMessage !== 'string' ||
        typeof parsed.readyToPlan !== 'boolean' ||
        typeof parsed.requirementsSummary !== 'string'
      )
        throw new BadGatewayException({
          code: 'AI_PROVIDER_RESPONSE_INVALID',
          message:
            'The AI provider response does not match the AI Builder contract.',
        });
      return {
        ...parsed,
        metadata: {
          provider: config.provider,
          model: config.model,
          responseId: typeof payload.id === 'string' ? payload.id : undefined,
          usage:
            payload.usage && typeof payload.usage === 'object'
              ? payload.usage
              : undefined,
        },
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private requestBody(
    config: AiRuntimeConfig,
    input: {
      language: string;
      workspaceId: string;
      applicationName: string;
      existingModelCount: number;
      existingPageCount: number;
      messages: ConversationMessage[];
    },
  ): Record<string, unknown> {
    const messages = [
      {
        role: config.apiStyle === 'RESPONSES' ? 'developer' : 'system',
        content: this.instructions(input, config.instructions),
      },
      ...input.messages.map((message) => ({
        role: message.role === 'USER' ? 'user' : 'assistant',
        content: message.content,
      })),
    ];
    if (config.apiStyle === 'CHAT_COMPLETIONS')
      return {
        model: config.model,
        messages,
        max_completion_tokens: config.maxOutputTokens,
        response_format: { type: 'json_object' },
      };
    return {
      model: config.model,
      store: false,
      max_output_tokens: config.maxOutputTokens,
      input: messages,
      text: {
        format: {
          type: 'json_schema',
          name: 'smartweb_ai_builder_response',
          strict: true,
          schema: this.schema(),
        },
      },
    };
  }

  private async enforceDailyLimit(workspaceId: string, limit: number) {
    const since = new Date();
    since.setUTCHours(0, 0, 0, 0);
    const requests = await this.prisma.aiBuilderMessage.count({
      where: {
        role: AiBuilderMessageRole.ASSISTANT,
        createdAt: { gte: since },
        session: { workspaceId },
      },
    });
    if (requests >= limit)
      throw new HttpException(
        {
          code: 'AI_BUILDER_DAILY_LIMIT_REACHED',
          message: `Workspace daily AI request limit (${limit}) was reached.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }

  private instructions(
    input: {
      language: string;
      applicationName: string;
      existingModelCount: number;
      existingPageCount: number;
    },
    custom?: string,
  ): string {
    return [
      'You are SmartWeb Architect AI, not a general-purpose chatbot.',
      'Only discuss and design applications that can be built inside SmartWeb.',
      'Ask short, concrete questions about users, roles, workflows, data, pages, forms, dashboards, permissions, and demo content.',
      'Do not answer unrelated general questions. Redirect them to the application-building task.',
      'Never request or reveal API keys, passwords, tokens, private infrastructure details, or data from another workspace.',
      'Do not generate SQL and do not claim anything was deployed or published.',
      'Ask one focused group of at most five questions per turn. When enough information is known, return readyToPlan=true and a complete plan.',
      'The plan must use lowercase snake_case model/field/page keys and lowercase kebab-case page slugs.',
      'Every model needs at least one non-system field. Do not add id, created_at, updated_at, created_by, owner_id, or version fields.',
      'Use only the enum and template values permitted by the JSON schema.',
      'Use blank pages only when no data model is needed; otherwise set modelKey to the matching model key.',
      'Optionally include up to five realistic demoRecords per model. dataJson must be valid JSON and use only fields declared on that model.',
      'Return exactly one valid JSON object and no markdown. Required shape: {"assistantMessage":string,"readyToPlan":boolean,"requirementsSummary":string,"plan":null|{"schemaVersion":1,"models":[{"key":string,"name":string,"pluralName":string,"ownershipMode":"SHARED"|"OWNER"|"ASSIGNED","fields":[{"key":string,"label":string,"type":string,"required":boolean,"unique":boolean,"indexed":boolean,"searchable":boolean,"sortable":boolean}]}],"pages":[{"key":string,"name":string,"slug":string,"type":"CUSTOM"|"DATA_TABLE"|"FORM"|"DETAIL"|"DASHBOARD","template":"blank"|"data-table"|"crud-management"|"analytics-overview","modelKey":string|null}],"demoRecords":[{"modelKey":string,"dataJson":string}]}}.',
      `Reply to the user in API language "${input.language}".`,
      `Application name: ${input.applicationName}. Existing models: ${input.existingModelCount}. Existing pages: ${input.existingPageCount}.`,
      input.existingModelCount || input.existingPageCount
        ? 'This first version can only apply a full AI plan to an empty draft. Explain that a new empty application is required before producing a plan.'
        : 'The draft is empty and can accept a full AI-generated plan.',
      custom?.trim() ? `Root instructions: ${custom.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  private outputText(payload: Record<string, unknown>): string {
    if (typeof payload.output_text === 'string') return payload.output_text;
    const choices = Array.isArray(payload.choices) ? payload.choices : [];
    const chatContent = (
      choices[0] as { message?: { content?: unknown } } | undefined
    )?.message?.content;
    if (typeof chatContent === 'string') return chatContent;
    const output = Array.isArray(payload.output) ? payload.output : [];
    for (const item of output) {
      if (!item || typeof item !== 'object') continue;
      const content = Array.isArray((item as { content?: unknown }).content)
        ? ((item as { content: unknown[] }).content ?? [])
        : [];
      for (const part of content)
        if (
          part &&
          typeof part === 'object' &&
          typeof (part as { text?: unknown }).text === 'string'
        )
          return (part as { text: string }).text;
    }
    throw new BadGatewayException({
      code: 'AI_PROVIDER_RESPONSE_EMPTY',
      message: 'The AI provider returned no usable output.',
    });
  }

  private schema(): Record<string, unknown> {
    const field = {
      type: 'object',
      additionalProperties: false,
      required: [
        'key',
        'label',
        'type',
        'required',
        'unique',
        'indexed',
        'searchable',
        'sortable',
      ],
      properties: {
        key: { type: 'string' },
        label: { type: 'string' },
        type: {
          type: 'string',
          enum: [
            'TEXT',
            'LONG_TEXT',
            'RICH_TEXT',
            'INTEGER',
            'DECIMAL',
            'CURRENCY',
            'PERCENT',
            'BOOLEAN',
            'DATE',
            'DATETIME',
            'TIME',
            'EMAIL',
            'PHONE',
            'URL',
            'SELECT',
            'MULTI_SELECT',
            'IMAGE',
            'FILE',
            'MULTIPLE_FILES',
          ],
        },
        required: { type: 'boolean' },
        unique: { type: 'boolean' },
        indexed: { type: 'boolean' },
        searchable: { type: 'boolean' },
        sortable: { type: 'boolean' },
      },
    };
    return {
      type: 'object',
      additionalProperties: false,
      required: [
        'assistantMessage',
        'readyToPlan',
        'requirementsSummary',
        'plan',
      ],
      properties: {
        assistantMessage: { type: 'string' },
        readyToPlan: { type: 'boolean' },
        requirementsSummary: { type: 'string' },
        plan: {
          anyOf: [
            { type: 'null' },
            {
              type: 'object',
              additionalProperties: false,
              required: ['schemaVersion', 'models', 'pages', 'demoRecords'],
              properties: {
                schemaVersion: { type: 'integer', const: 1 },
                models: {
                  type: 'array',
                  maxItems: 20,
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: [
                      'key',
                      'name',
                      'pluralName',
                      'ownershipMode',
                      'fields',
                    ],
                    properties: {
                      key: { type: 'string' },
                      name: { type: 'string' },
                      pluralName: { type: 'string' },
                      ownershipMode: {
                        type: 'string',
                        enum: ['SHARED', 'OWNER', 'ASSIGNED'],
                      },
                      fields: {
                        type: 'array',
                        minItems: 1,
                        maxItems: 100,
                        items: field,
                      },
                    },
                  },
                },
                pages: {
                  type: 'array',
                  maxItems: 30,
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: [
                      'key',
                      'name',
                      'slug',
                      'type',
                      'template',
                      'modelKey',
                    ],
                    properties: {
                      key: { type: 'string' },
                      name: { type: 'string' },
                      slug: { type: 'string' },
                      type: {
                        type: 'string',
                        enum: [
                          'CUSTOM',
                          'DATA_TABLE',
                          'FORM',
                          'DETAIL',
                          'DASHBOARD',
                        ],
                      },
                      template: {
                        type: 'string',
                        enum: [
                          'blank',
                          'data-table',
                          'crud-management',
                          'analytics-overview',
                        ],
                      },
                      modelKey: { type: ['string', 'null'] },
                    },
                  },
                },
                demoRecords: {
                  type: 'array',
                  maxItems: 50,
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['modelKey', 'dataJson'],
                    properties: {
                      modelKey: { type: 'string' },
                      dataJson: {
                        type: 'string',
                        description:
                          'A JSON object containing only non-system field keys and primitive values.',
                      },
                    },
                  },
                },
              },
            },
          ],
        },
      },
    };
  }
}
