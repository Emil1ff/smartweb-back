export interface RequestContext {
  requestId: string;
  ip: string | null;
  userAgent: string | null;
  locale: string | null;
  workspaceId: string | null;
  applicationId: string | null;
}
