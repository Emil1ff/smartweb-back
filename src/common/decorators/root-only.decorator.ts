import { SetMetadata } from '@nestjs/common';
import { ROOT_ONLY_KEY } from '@/common/constants/auth.constants';

export const RootOnly = () => SetMetadata(ROOT_ONLY_KEY, true);
