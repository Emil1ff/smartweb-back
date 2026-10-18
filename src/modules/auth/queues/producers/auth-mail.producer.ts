import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import {
  AUTH_MAIL_QUEUE,
  type AuthMailJob,
} from '@/modules/auth/queues/auth-mail.types';

@Injectable()
export class AuthMailProducer {
  constructor(
    @InjectQueue(AUTH_MAIL_QUEUE)
    private readonly queue: Queue<AuthMailJob>,
  ) {}

  enqueue(name: string, job: AuthMailJob) {
    return this.queue.add(name, job, { jobId: randomUUID() });
  }
}
