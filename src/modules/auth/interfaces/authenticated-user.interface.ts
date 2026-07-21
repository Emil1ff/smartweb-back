export interface AuthenticatedUser {
  id: string;
  sessionId: string;
  authenticatedAt: Date;
  username: string;
  email: string;
  isRoot: boolean;
  roles: string[];
  permissions: string[];
}
