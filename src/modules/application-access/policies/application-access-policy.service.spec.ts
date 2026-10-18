import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';

describe('ApplicationAccessPolicyService workspace boundary', () => {
  let capturedQuery: unknown;
  const findFirst = jest.fn((query: unknown) => {
    capturedQuery = query;
    return Promise.resolve({
      id: 'application-id',
      workspaceId: 'workspace-id',
    });
  });
  const setScope = jest.fn();
  const policy = new ApplicationAccessPolicyService(
    { application: { findFirst } } as never,
    { setScope } as never,
  );
  const root = { id: 'root-id', isRoot: true } as AuthenticatedUser;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedQuery = undefined;
  });

  it('requires an active workspace even for the platform root', async () => {
    await policy.requireOwner(root, 'application-id');

    expect(
      (capturedQuery as { where: Record<string, unknown> }).where,
    ).toMatchObject({
      id: 'application-id',
      deletedAt: null,
      workspace: { deletedAt: null },
    });
  });
});
