import { Request, Response } from 'express';
import { RequestContextMiddleware } from '@/common/middlewares/request-context.middleware';
import { RequestContextService } from '@/common/interfaces/request-context.service';

describe('RequestContextMiddleware', () => {
  it('adds the same request id to the request and response', () => {
    const request = {
      headers: {},
      header: () => undefined,
    } as unknown as Request;
    const setHeader = jest.fn();
    const response = { setHeader } as unknown as Response;
    const next = jest.fn();

    const contextService = new RequestContextService();
    new RequestContextMiddleware(contextService).use(request, response, next);

    expect(request.headers['x-request-id']).toEqual(expect.any(String));
    expect(setHeader).toHaveBeenCalledWith(
      'x-request-id',
      request.headers['x-request-id'],
    );
    expect(next).toHaveBeenCalledTimes(1);
  });
});
