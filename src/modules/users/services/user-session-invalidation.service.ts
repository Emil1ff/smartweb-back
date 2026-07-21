import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

@Injectable()
export class UserSessionInvalidationService {
  async revoke(
    tx: Prisma.TransactionClient,
    userId: string,
    reason: string,
    now = new Date(),
  ) {
    await tx.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
    });
    await tx.session.updateMany({
      where: { userId, isRevoked: false },
      data: { isRevoked: true, revokedAt: now, revokeReason: reason },
    });
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now, revokeReason: reason },
    });
  }
}
