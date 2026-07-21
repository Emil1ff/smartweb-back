import { SetMetadata } from '@nestjs/common';
import { IS_OPTIONAL_AUTH_KEY } from '@/modules/auth/constants/auth.constants';

export const OptionalAuth = () => SetMetadata(IS_OPTIONAL_AUTH_KEY, true);
