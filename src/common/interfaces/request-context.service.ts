import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { RequestContext } from '@/common/interfaces/request-context.interface';

@Injectable()
export class RequestContextService {
  private readonly storage = new AsyncLocalStorage<RequestContext>();

  run(context: RequestContext, callback: () => void): void {
    this.storage.run(context, callback);
  }

  get(): RequestContext | undefined {
    return this.storage.getStore();
  }

  getRequired(): RequestContext {
    const context = this.get();
    if (!context) throw new Error('Request context is not available.');
    return context;
  }

  setScope(scope: {
    workspaceId?: string | null;
    applicationId?: string | null;
  }): void {
    const context = this.getRequired();
    if (scope.workspaceId !== undefined)
      context.workspaceId = scope.workspaceId;
    if (scope.applicationId !== undefined)
      context.applicationId = scope.applicationId;
  }
}
