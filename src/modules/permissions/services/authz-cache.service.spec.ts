import { AuthzCacheService } from '@/modules/permissions/services/authz-cache.service';

describe('AuthzCacheService', () => {
  it('deduplicates and invalidates cached permissions', async () => {
    const cache = new AuthzCacheService();
    await cache.set('user-1', ['Users.View', 'Users.View']);
    expect(await cache.get('user-1')).toEqual(['Users.View']);
    await cache.invalidateMany(['user-1']);
    expect(await cache.get('user-1')).toBeNull();
    cache.onModuleDestroy();
  });
});
