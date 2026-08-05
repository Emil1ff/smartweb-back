import { AiBuilderOpenAiService } from '@/modules/ai-builder/services/ai-builder-openai.service';
import type { PlatformIntegrationsService } from '@/modules/integrations/services/platform-integrations.service';
import type { PrismaService } from '@/database/prisma.service';

describe('AiBuilderOpenAiService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('uses the root-managed model and structured Responses API contract', async () => {
    const integrations = {
      ai: jest.fn().mockResolvedValue({
        provider: 'OPENAI',
        apiStyle: 'RESPONSES',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'secret-key',
        model: 'gpt-test',
        dailyRequestLimit: 25,
        maxOutputTokens: 4000,
      }),
    };
    const prisma = {
      aiBuilderMessage: { count: jest.fn().mockResolvedValue(3) },
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        id: 'resp_1',
        output_text: JSON.stringify({
          assistantMessage: 'Who will use the system?',
          readyToPlan: false,
          requirementsSummary: '',
          plan: null,
        }),
        usage: { input_tokens: 10, output_tokens: 12 },
      }),
    });
    global.fetch = fetchMock;
    const service = new AiBuilderOpenAiService(
      integrations as unknown as PlatformIntegrationsService,
      prisma as unknown as PrismaService,
    );

    const result = await service.respond({
      language: 'az',
      workspaceId: '00000000-0000-0000-0000-000000000001',
      applicationName: 'Clinic',
      existingModelCount: 0,
      existingPageCount: 0,
      messages: [{ role: 'USER', content: 'Klinika sistemi qur.' }],
    });

    expect(result.assistantMessage).toBe('Who will use the system?');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calls = fetchMock.mock.calls as unknown as Array<
      [string, { body: string }]
    >;
    const request = JSON.parse(calls[0][1].body) as Record<string, unknown>;
    expect(request).toMatchObject({
      model: 'gpt-test',
      store: false,
      max_output_tokens: 4000,
    });
    expect(request.text).toMatchObject({
      format: {
        type: 'json_schema',
        name: 'smartweb_ai_builder_response',
        strict: true,
      },
    });
  });

  it('uses Groq chat completions and reads its structured output', async () => {
    const integrations = {
      ai: jest.fn().mockResolvedValue({
        provider: 'GROQ',
        apiStyle: 'CHAT_COMPLETIONS',
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: 'groq-secret',
        model: 'llama-test',
        dailyRequestLimit: 25,
        maxOutputTokens: 3500,
      }),
    };
    const prisma = {
      aiBuilderMessage: { count: jest.fn().mockResolvedValue(0) },
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        id: 'chatcmpl_1',
        choices: [
          {
            message: {
              content: JSON.stringify({
                assistantMessage: 'İstifadəçi rolları hansılardır?',
                readyToPlan: false,
                requirementsSummary: '',
                plan: null,
              }),
            },
          },
        ],
      }),
    });
    global.fetch = fetchMock;
    const service = new AiBuilderOpenAiService(
      integrations as unknown as PlatformIntegrationsService,
      prisma as unknown as PrismaService,
    );

    const result = await service.respond({
      language: 'az',
      workspaceId: '00000000-0000-0000-0000-000000000001',
      applicationName: 'Clinic',
      existingModelCount: 0,
      existingPageCount: 0,
      messages: [{ role: 'USER', content: 'Klinika sistemi qur.' }],
    });

    expect(result.metadata.provider).toBe('GROQ');
    const calls = fetchMock.mock.calls as unknown as Array<
      [string, { body: string }]
    >;
    expect(calls[0][0]).toBe('https://api.groq.com/openai/v1/chat/completions');
    const request = JSON.parse(calls[0][1].body) as Record<string, unknown>;
    expect(request).toMatchObject({
      model: 'llama-test',
      max_completion_tokens: 3500,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'smartweb_ai_builder_response',
          strict: true,
        },
      },
    });
  });

  it('blocks a workspace after its daily request allowance is used', async () => {
    const integrations = {
      ai: jest.fn().mockResolvedValue({
        provider: 'GROQ',
        apiStyle: 'CHAT_COMPLETIONS',
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: 'secret-key',
        model: 'gpt-test',
        dailyRequestLimit: 2,
        maxOutputTokens: 2000,
      }),
    };
    const prisma = {
      aiBuilderMessage: { count: jest.fn().mockResolvedValue(2) },
    };
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    const service = new AiBuilderOpenAiService(
      integrations as unknown as PlatformIntegrationsService,
      prisma as unknown as PrismaService,
    );

    await expect(
      service.respond({
        language: 'az',
        workspaceId: '00000000-0000-0000-0000-000000000001',
        applicationName: 'Clinic',
        existingModelCount: 0,
        existingPageCount: 0,
        messages: [{ role: 'USER', content: 'Klinika sistemi qur.' }],
      }),
    ).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
