import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export type AuthEventInput = {
  type: string;
  aggregateType: 'User' | 'Session' | 'QrLoginChallenge' | 'TwoFactorSecret';
  aggregateId: string;
  userId?: string | null;
  payload?: Record<string, unknown>;
};

@Injectable()
export class AuthOutboxService {
  record(tx: Prisma.TransactionClient, event: AuthEventInput) {
    return tx.outboxEvent.create({
      data: {
        eventType: event.type,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        payload: {
          eventVersion: 1,
          userId: event.userId ?? null,
          ...event.payload,
        },
      },
    });
  }
}
