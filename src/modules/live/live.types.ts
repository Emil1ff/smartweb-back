export type LivePrincipal = {
  userId: string;
  sessionId: string;
  roles: string[];
  isRoot: boolean;
  expiresAt: number;
};

export type LiveDomainEvent = {
  id: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  occurredAt: string;
};
