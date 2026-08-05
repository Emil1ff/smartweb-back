import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainNameService } from '@/modules/domains/services/domain-name.service';

describe('DomainNameService', () => {
  const config = {
    get: jest.fn((key: string, fallback?: string) => {
      if (key === 'domain.platformBaseDomain') return 'smartweb.test';
      if (key === 'domain.cnameTarget') return 'domains.smartweb.test';
      return fallback;
    }),
  } as unknown as ConfigService;
  const service = new DomainNameService(config);

  it('normalizes public IDN hostnames and creates deterministic DNS names', () => {
    const hostname = service.normalize('  BÜCHER.Example. ');
    expect(hostname).toBe('xn--bcher-kva.example');
    expect(service.verificationRecord(hostname)).toBe(
      '_smartweb-verification.xn--bcher-kva.example',
    );
    expect(service.cnameTarget()).toBe('domains.smartweb.test');
  });

  it.each([
    'https://example.com',
    'example.com/path',
    '127.0.0.1',
    '*.example.com',
    'localhost',
    'tenant.smartweb.test',
  ])('rejects unsafe or reserved hostname %s', (value) => {
    expect(() => service.normalize(value)).toThrow(BadRequestException);
  });
});
