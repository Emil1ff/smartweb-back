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
  scope?: {
    workspaceId?: string;
    applicationId?: string;
    modelId?: string;
    modelKey?: string;
  };
  /** Optional client-facing fields (e.g. notification toast title/body). */
  data?: Record<string, unknown>;
};
