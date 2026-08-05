import { Injectable } from '@nestjs/common';
import { resolveTxt } from 'node:dns/promises';

@Injectable()
export class DnsLookupService {
  resolveTxt(hostname: string): Promise<string[][]> {
    return resolveTxt(hostname);
  }
}
