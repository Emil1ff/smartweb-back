import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';

export const CurrentSession = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined => {
    return context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>()
      .user?.sessionId;
  },
);
