import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiExtension } from '@nestjs/swagger';
import { IS_OPTIONAL_AUTH_KEY } from '@/modules/auth/constants/auth.constants';

export const OptionalAuth = () =>
  applyDecorators(
    SetMetadata(IS_OPTIONAL_AUTH_KEY, true),
    ApiExtension('x-auth-mode', 'optional'),
  );
