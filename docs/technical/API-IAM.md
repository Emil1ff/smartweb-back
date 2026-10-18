# IAM API — endpoint və database axını

Qısaltma: `R` read, `W` write, `L` lock. Bütün mutation-lar request context və stable error code daşıyır.

## Auth

| Endpoint | Auth | R/W cədvəllər | Transaction və nəticə |
|---|---|---|---|
| `POST /auth/register` | Public, rate limit | R languages/roles; W users, profiles, settings, preferences, user_roles, verification_tokens, audit, outbox | normalize+unique; user aggregate + default role + verify-mail event atomik; `201` |
| `POST /auth/login` | Public, rate limit | R users, oauth, roles; W login_histories, devices, sessions, refresh_tokens, audit | generic credential check; 2FA yoxdursa session/token; varsa auth_challenge; `200` |
| `POST /auth/refresh` | Refresh credential | R/L refresh_tokens, sessions, users; W old/new refresh token, session, audit | family rotation atomik; reuse bütün family/session revoke; `200` |
| `POST /auth/logout` | Access/refresh | R/L session/token; W sessions, refresh_tokens, revoked_jtis?, audit | idempotent current revoke; `200/204` |
| `POST /auth/logout-all` | Access | L user; W token_version++, sessions, refresh_tokens, audit/outbox | bütün application/platform session-ları siyasətə görə revoke; `200` |
| `GET /auth/me` | Access | R users/profile/settings/roles/permissions/2FA | safe mapper; Root permission `[*]`; `200` |
| `GET /auth/sessions` | Access | R sessions/devices | yalnız öz aktiv/recent session-ları; current token sid ilə hesablanır |
| `DELETE /auth/sessions/{id}` | Access + ownership | R/L session; W session/tokens/audit | başqa user üçün `404`; idempotent revoke |
| `GET /auth/audit` | Access | R audit_logs | actor/subject own-security filter + cursor |

### Register detallı axın

```text
DTO validate/normalize
→ email/username availability
→ password hash
→ BEGIN
  users
  user_profiles
  user_settings
  notification_preferences
  user_roles(default CUSTOMER)
  email_verification_tokens(last active supersede)
  audit_logs(AUTH_REGISTERED)
  outbox_events(mail.verify-email + iam.user.registered)
→ COMMIT → 201 generic safe user
```

Duplicate constraint `409 AUTH_USER_EXISTS`; response hansı field-in mövcud olduğunu public siyasətə görə ümumiləşdirə bilər.

### Login detallı axın

```text
normalized identifier lookup
→ dummy hash compare if user absent
→ status/lock/password checks
→ failure: login_history + counter/lock policy, generic 401
→ success: counter reset
  → 2FA enabled: single-use auth_challenge, no active session/token
  → otherwise Device upsert + Session + RefreshToken
→ audit/login history
```

Access JWT DB-də saxlanmır; `sid`, `sub`, `ver`, `sst`, issuer/audience/type daşıyır.

## Email və password

| Endpoint | Cədvəllər | Davranış |
|---|---|---|
| `POST /verify-email/request` | users, email_verification_tokens, audit, outbox | həmişə generic `202`; əvvəlki token supersede; rate limit |
| `POST /verify-email/confirm` | L token+user+pending membership/application/workspace/published release/roles; W token.used, user.verified, membership status, audit/outbox | purpose/expiry/replay yoxla; pending registration eligibility-ni row lock altında yenidən yoxla; uyğunsuz membership-i görünən `SUSPENDED` vəziyyətdə saxla; atomik verify |
| `POST /forgot-password` | users, password_reset_tokens, audit, outbox | generic `202`; account/provider status sızmır |
| `POST /reset-password` | L token+user; W user hash/stamp/version, all sessions/tokens, audit/outbox | token use + password + global revoke atomik |
| `POST /change-password` | user/session/tokens/audit/outbox | current password/recent auth; stamp/version; other sessions revoke; current token pair rotate |

## Google OAuth

| Endpoint | Cədvəllər | Davranış |
|---|---|---|
| `GET /auth/google` | auth_challenges/idempotent state | verified application return origin, state+nonce+PKCE create; redirect |
| `GET /auth/google/callback` | auth_challenges, oauth_accounts, users aggregate, memberships?, sessions/tokens, audit/outbox | state consume; provider identity; safe link/create; short-lived code və application redirect |
| `POST /auth/oauth/exchange` | challenge/code L, session/token W | code one-time exchange; domain/application binding |

## 2FA

| Endpoint | Cədvəllər | Davranış |
|---|---|---|
| `POST /2fa/setup` | two_factor_secrets, audit | recent auth; inactive encrypted secret replace |
| `POST /2fa/enable` | secret L, recovery_codes W, user stamp/version, sessions/tokens/audit | TOTP verify; codes hash; other sessions revoke; raw codes bir dəfə response |
| `POST /2fa/disable` | secret/codes/user/sessions/tokens/audit | password+TOTP/recovery; disable və revoke |
| `POST /2fa/login-verify` | auth_challenge L, secret/codes, device/session/token/login_history/audit | attempt/expiry; code atomik consume; sonra normal session |
| `POST /2fa/recovery-codes/regenerate` | old/new codes, audit | recent auth; köhnələr revoke; yenilər bir dəfə göstərilir |

## Permissions və Modules

| Endpoint | Permission | Cədvəllər və davranış |
|---|---|---|
| `GET /modules` | `Modules.View` | iam_modules + permissions grouped |
| `POST /modules` | `Modules.Create` | module W + audit/outbox; code immutable |
| `GET /modules/{id}` | `Modules.View` | module/permissions R |
| `PATCH /modules/{id}` | `Modules.Update` | versioned allow-list; system identity protected |
| `POST /modules/{id}/activate` | `Modules.Activate` | status W + authz cache invalidation |
| `POST /modules/{id}/deactivate` | `Modules.Deactivate` | effective child permissions disable; audit/event |
| `GET /permissions` | `Permissions.View` | permission/module + usage count, cursor |
| `POST /permissions` | `Permissions.Create` | prefix/module/unique validate; W permission/audit/outbox; Root assignment yoxdur |
| `GET /permissions/{id}` | `Permissions.View` | permission/module/roles count |
| `PATCH /permissions/{id}` | `Permissions.Update` | display fields only; code immutable |
| `POST /permissions/{id}/activate` | `Permissions.Activate` | W status + affected authz invalidation |
| `POST /permissions/{id}/deactivate` | `Permissions.Deactivate` | W status; assignments audit üçün qalır, effective authz-dən çıxır |

## Roles

| Endpoint | Permission | Cədvəllər və transaction |
|---|---|---|
| `GET /roles` | `Roles.View` | roles + permission/user counts |
| `POST /roles` | `Roles.Create` | operator priority; client system/root/default yaza bilməz; role+audit/event |
| `GET /roles/{id}` | `Roles.View` | role, claims, effective permissions (`*` Root) |
| `PATCH /roles/{id}` | `Roles.Update` | version/priority; Root/system protected |
| `DELETE /roles/{id}` | `Roles.Delete` | Root/system/default/usage check; soft delete/deactivate |
| `POST /roles/{id}/activate` | `Roles.Activate` | status + cache invalidation |
| `POST /roles/{id}/deactivate` | `Roles.Deactivate` | default/Root block; status + affected users invalidation |
| `GET /roles/{id}/permissions` | `Roles.View` | Root → `[*]`, normal role join |
| `PUT /roles/{id}/permissions` | `Roles.AssignPermissions` | L role; active permission set və actor-un authoritative effective grant ceiling-i; Root bypass; Root/system/security-role protection; diff joins; version+audit+outbox+cache |
| `GET /roles/{id}/users` | `Roles.ViewUsers` | user_roles/users cursor, sensitive mapper |

Root mutasiyası `409 ROLE_ROOT_IMMUTABLE`; yalnız bootstrap migration Root yaradır. Role-permission set Root üçün heç vaxt row yaratmır.

## Users

| Endpoint | Permission/policy | Cədvəllər və davranış |
|---|---|---|
| `GET /users` | `Users.View` | users/profile/roles cursor; deleted visibility explicit |
| `POST /users` | `Users.Create` | user aggregate + invite/temp credential + default role + audit/outbox |
| `GET /users/{id}` | `Users.View` | safe aggregate; security secret yoxdur |
| `PATCH /users/{id}` | `Users.Update` + priority | allow-list; email identity sadə PATCH deyil |
| `DELETE /users/{id}` | `Users.Delete` + priority | L target/Root count; soft delete + all revoke + audit/outbox |
| `POST /users/{id}/restore` | `Users.Restore` | unique conflict/status check; restore+audit |
| `POST /users/{id}/activate` | `Users.Activate` | status transition |
| `POST /users/{id}/deactivate` | `Users.Deactivate` | self/last Root block; revoke sessions |
| `POST /users/{id}/lock` | `Users.Lock` | duration/reason; self/priority/Root policy; revoke |
| `POST /users/{id}/unlock` | `Users.Unlock` | status/counter reset audit |
| `GET /users/{id}/roles` | `Users.View` | user_roles/roles |
| `PUT /users/{id}/roles` | `Users.AssignRole` | L target + Root role/count; priority/self escalation; atomic diff/cache/event |
| `GET/PATCH /users/me/profile` | ownership | user_profiles; identity email/phone ayrıca workflow |
| `GET/PATCH /users/me/settings` | ownership | user_settings/languages |
| `GET/PATCH /users/me/notification-preferences` | ownership | notification_preferences |

## IAM error/invariant minimumu

```text
AUTH_INVALID_CREDENTIALS, AUTH_ACCOUNT_UNAVAILABLE,
AUTH_TOKEN_INVALID, AUTH_TOKEN_EXPIRED, AUTH_REFRESH_REUSED,
AUTH_2FA_REQUIRED, AUTH_2FA_INVALID,
USER_NOT_FOUND, USER_LAST_ROOT_REQUIRED, USER_PRIORITY_FORBIDDEN,
ROLE_NOT_FOUND, ROLE_NAME_EXISTS, ROLE_ROOT_IMMUTABLE,
ROLE_SYSTEM_IMMUTABLE, ROLE_DEFAULT_REQUIRED, ROLE_PRIORITY_FORBIDDEN,
PERMISSION_NOT_FOUND, PERMISSION_CODE_EXISTS,
PERMISSION_SYSTEM_IMMUTABLE, RESOURCE_VERSION_CONFLICT
```

