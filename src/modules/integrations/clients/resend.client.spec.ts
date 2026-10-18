import {
  ResendClient,
  ResendClientError,
  type ResendEmailRequest,
} from '@/modules/integrations/clients/resend.client';

describe('ResendClient', () => {
  const originalFetch = global.fetch;
  const request: ResendEmailRequest = {
    from: 'SmartCare <noreply@smartcare.example>',
    to: ['patient@example.com'],
    subject: 'Appointment confirmed',
    text: 'Your appointment is confirmed.',
    html: '<p>Your appointment is confirmed.</p>',
    reply_to: 'support@smartcare.example',
  };

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('posts the fixed Resend contract and returns only the message id', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      response(200, {
        id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794',
        ignored: 'provider metadata',
      }),
    );
    global.fetch = fetchMock;

    const result = await new ResendClient().send(
      're_test_api_key',
      'appointment:123:confirmed',
      request,
    );

    expect(result).toBe('49a3999c-0ce1-4ea6-ab68-afcd6dc2e794');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.resend.com/emails');
    expect(options.method).toBe('POST');
    expect(options.headers).toEqual({
      Authorization: 'Bearer re_test_api_key',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'appointment:123:confirmed',
    });
    expect(JSON.parse(options.body as string)).toEqual(request);
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('rejects an unsafe idempotency key before a network call', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;

    await expect(
      new ResendClient().send(
        're_test_api_key',
        'safe\r\nX-Injected: true',
        request,
      ),
    ).rejects.toMatchObject({
      code: 'invalid_idempotency_key',
      retryable: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [408, 'validation_error', true],
    [429, 'rate_limit_exceeded', true],
    [503, 'internal_server_error', true],
    [409, 'concurrent_idempotent_requests', true],
    [409, 'invalid_idempotent_request', false],
    [422, 'validation_error', false],
  ])(
    'classifies HTTP %s / %s retryability',
    async (status, name, retryable) => {
      global.fetch = jest.fn().mockResolvedValue(
        response(status, {
          name,
          message: 'patient@example.com / Appointment confirmed / re_secret',
        }),
      );

      await expect(
        new ResendClient().send(
          're_test_api_key',
          'appointment:123:confirmed',
          request,
        ),
      ).rejects.toMatchObject({ status, code: name, retryable });
    },
  );

  it('turns provider details into a generic safe error', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      response(400, {
        name: 'patient_example_com_appointment_confirmed_re_secret',
        message: 'patient@example.com / Appointment confirmed / re_secret',
      }),
    );

    let caught: unknown;
    try {
      await new ResendClient().send(
        're_test_api_key',
        'appointment:123:confirmed',
        request,
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ResendClientError);
    const safeError = caught as ResendClientError;
    expect(safeError).toMatchObject({
      status: 400,
      code: 'resend_http_400',
      retryable: false,
      message: 'Resend email delivery failed.',
    });
    expect(JSON.stringify(safeError)).not.toContain('patient@example.com');
    expect(JSON.stringify(safeError)).not.toContain('Appointment confirmed');
    expect(JSON.stringify(safeError)).not.toContain('re_secret');
  });

  it('classifies network failures as retryable without exposing the cause', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(
        new Error('patient@example.com Appointment confirmed re_secret'),
      );

    await expect(
      new ResendClient().send(
        're_test_api_key',
        'appointment:123:confirmed',
        request,
      ),
    ).rejects.toMatchObject({
      code: 'resend_network_error',
      retryable: true,
      message: 'Resend email delivery failed.',
    });
  });

  it('aborts a timed-out request and classifies it as retryable', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('provider timeout with sensitive details'));
          });
        }),
    );

    const send = new ResendClient().send(
      're_test_api_key',
      'appointment:123:confirmed',
      request,
    );
    const assertion = expect(send).rejects.toMatchObject({
      code: 'resend_timeout',
      retryable: true,
      message: 'Resend email delivery failed.',
    });
    await jest.advanceTimersByTimeAsync(10_001);
    await assertion;
  });

  it('keeps the timeout active while the response body is being read', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn((_url: string | URL | Request, init?: RequestInit) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          new Promise<unknown>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('sensitive stalled response'));
            });
          }),
      } as Response),
    );

    const send = new ResendClient().send(
      're_test_api_key',
      'appointment:123:confirmed',
      request,
    );
    const assertion = expect(send).rejects.toMatchObject({
      code: 'resend_timeout',
      retryable: true,
      message: 'Resend email delivery failed.',
    });
    await jest.advanceTimersByTimeAsync(10_001);
    await assertion;
  });

  it('treats a successful response without a message id as retryable', async () => {
    global.fetch = jest.fn().mockResolvedValue(response(200, { ok: true }));

    await expect(
      new ResendClient().send(
        're_test_api_key',
        'appointment:123:confirmed',
        request,
      ),
    ).rejects.toMatchObject({
      status: 200,
      code: 'resend_invalid_response',
      retryable: true,
    });
  });
});

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}
