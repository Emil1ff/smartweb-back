import { BadRequestException } from '@nestjs/common';
import { validatePermissionCode } from '@/modules/permissions/validators/permission-code.validator';

describe('validatePermissionCode', () => {
  it('returns the action for a matching module prefix', () => {
    expect(validatePermissionCode('Orders', 'Orders.Cancel')).toBe('Cancel');
  });

  it('rejects a permission belonging to another module', () => {
    expect(() => validatePermissionCode('Orders', 'Users.View')).toThrow(
      BadRequestException,
    );
  });

  it('rejects a non-PascalCase action', () => {
    expect(() => validatePermissionCode('Orders', 'Orders.cancel')).toThrow(
      BadRequestException,
    );
  });
});
