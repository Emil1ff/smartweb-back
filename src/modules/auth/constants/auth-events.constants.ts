export const AUTH_EVENTS = {
  REGISTERED: 'iam.auth.registered.v1',
  LOGIN_SUCCEEDED: 'iam.auth.login_succeeded.v1',
  LOGIN_FAILED: 'iam.auth.login_failed.v1',
  TOKEN_REFRESHED: 'iam.auth.token_refreshed.v1',
  LOGGED_OUT: 'iam.auth.logged_out.v1',
  EMAIL_VERIFIED: 'iam.auth.email_verified.v1',
  PASSWORD_CHANGED: 'iam.auth.password_changed.v1',
  TWO_FACTOR_ENABLED: 'iam.auth.2fa_enabled.v1',
  QR_LOGIN_SUCCEEDED: 'iam.auth.qr_login_succeeded.v1',
} as const;
