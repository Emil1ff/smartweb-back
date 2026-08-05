import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';

@Injectable()
export class DomainNameService {
  constructor(private readonly config: ConfigService) {}

  normalize(input: string): string {
    const candidate = input.trim().toLowerCase().replace(/\.$/, '');
    if (
      !candidate ||
      candidate.includes('://') ||
      candidate.includes('/') ||
      candidate.includes(':') ||
      candidate.includes('*') ||
      isIP(candidate)
    )
      this.invalid();
    const hostname = domainToASCII(candidate);
    if (
      !hostname ||
      hostname.length > 253 ||
      !hostname.includes('.') ||
      !hostname
        .split('.')
        .every(
          (label) =>
            label.length >= 1 &&
            label.length <= 63 &&
            /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
        )
    )
      this.invalid();
    const platform = this.config
      .get<string>('domain.platformBaseDomain', 'localhost')
      .toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname === platform ||
      hostname.endsWith(`.${platform}`)
    )
      throw new BadRequestException({
        code: 'CUSTOM_DOMAIN_RESERVED',
        message:
          'Platform and local hostnames cannot be claimed as custom domains.',
      });
    return hostname;
  }

  verificationRecord(hostname: string): string {
    return `_smartweb-verification.${hostname}`;
  }

  cnameTarget(): string {
    return this.config.get<string>(
      'domain.cnameTarget',
      'domains.smartweb.app',
    );
  }

  private invalid(): never {
    throw new BadRequestException({
      code: 'CUSTOM_DOMAIN_INVALID',
      message: 'Enter a valid public hostname without protocol, port or path.',
    });
  }
}
