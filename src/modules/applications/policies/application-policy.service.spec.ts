import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';

describe('ApplicationPolicyService workspace boundary', () => {
  let capturedQuery: unknown;
  const findFirst = jest.fn((query: unknown) => {
    capturedQuery = query;
    return Promise.resolve({
      id: 'application-id',
      workspaceId: 'workspace-id',
      workspace: { memberships: [] },
    });
  });
  const setScope = jest.fn();
  const policy = new ApplicationPolicyService(
    { application: { findFirst } } as never,
    { setScope } as never,
  );
  const root = { id: 'root-id', isRoot: true } as AuthenticatedUser;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedQuery = undefined;
  });

  it('still requires an active workspace when loading a deleted application', async () => {
    await policy.require(root, 'application-id', undefined, true);

    const where = (capturedQuery as { where: Record<string, unknown> }).where;
    expect(where).not.toHaveProperty('deletedAt');
    expect(where).toMatchObject({
      id: 'application-id',
      workspace: { deletedAt: null },
    });
  });
});
