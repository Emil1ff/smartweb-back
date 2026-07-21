import { BadRequestException } from '@nestjs/common';

export function validatePermissionCode(
  moduleCode: string,
  permissionCode: string,
): string {
  const expectedPrefix = `${moduleCode}.`;
  if (!permissionCode.startsWith(expectedPrefix))
    throw new BadRequestException({
      code: 'PERMISSION_MODULE_PREFIX_INVALID',
      message: `Permission code must start with ${expectedPrefix}`,
    });
  const action = permissionCode.slice(expectedPrefix.length);
  if (!/^[A-Z][A-Za-z0-9]*$/.test(action))
    throw new BadRequestException({
      code: 'PERMISSION_ACTION_INVALID',
      message: 'Permission action must use PascalCase.',
    });
  if (permissionCode === '*')
    throw new BadRequestException({
      code: 'PERMISSION_WILDCARD_FORBIDDEN',
      message: 'Wildcard permission cannot be stored.',
    });
  return action;
}
