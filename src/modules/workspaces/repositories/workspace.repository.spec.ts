import { WorkspaceRepository } from '@/modules/workspaces/repositories/workspace.repository';

describe('WorkspaceRepository access boundary', () => {
  let capturedQuery: unknown;
  const findFirst = jest.fn((query: unknown) => {
    capturedQuery = query;
    return Promise.resolve(null);
  });
  const repository = new WorkspaceRepository({
    workspace: { findFirst },
  } as never);

  beforeEach(() => {
    jest.clearAllMocks();
    capturedQuery = undefined;
  });

  it('excludes soft-deleted workspaces from ordinary access', async () => {
    await repository.findAccessible('user-id', false, 'workspace-id');

    expect(
      (capturedQuery as { where: Record<string, unknown> }).where,
    ).toMatchObject({
      id: 'workspace-id',
      deletedAt: null,
    });
  });

  it('includes deleted workspaces only when explicitly requested for restore', async () => {
    await repository.findAccessible('user-id', false, 'workspace-id', true);

    expect(
      (capturedQuery as { where: Record<string, unknown> }).where,
    ).not.toHaveProperty('deletedAt');
  });
});
