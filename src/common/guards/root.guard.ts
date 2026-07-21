import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROOT_ONLY_KEY } from '@/common/constants/auth.constants';
import { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';

@Injectable()
export class RootGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const rootOnly = this.reflector.getAllAndOverride<boolean>(ROOT_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!rootOnly) return true;
    const user = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>().user;
    if (user?.isRoot) return true;
    throw new ForbiddenException(
      'This operation is restricted to the Root role.',
    );
  }
}
