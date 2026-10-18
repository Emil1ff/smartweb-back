import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { authenticator } from 'otplib';
import { cleanupAuditBillingAccounts } from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.SYSTEM_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-8);
const password = 'SystemAudit123!';
const rootEmail = `system.audit.${runId}@example.test`;
const managedEmail = `managed.audit.${runId}@example.test`;
const moduleCode = `AuditProbe${runId}`;
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  }),
});

const state = {
  rootUserId: null,
  managedUserId: null,
  roleId: null,
  moduleId: null,
  permissionId: null,
  workspaceId: null,
  aggregateIds: [],
};
const checks = [];

function assert(condition, message, details) {
  if (!condition)
    throw new Error(
      `${message}${details ? `: ${JSON.stringify(details)}` : ''}`,
    );
}

async function waitForNextTotp(secret, previousCode) {
  for (let attempt = 0; attempt < 70; attempt += 1) {
    const code = authenticator.generate(secret);
    if (code !== previousCode) return code;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Timed out waiting for the next TOTP window');
}

async function request(
  method,
  path,
  { token, body, headers, expected = [200] } = {},
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
      'x-request-id': `system-audit-${runId}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  const passed = expected.includes(response.status);
  checks.push({ method, path, status: response.status, passed });
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${method.padEnd(6)} ${String(response.status).padEnd(3)} ${path}`,
  );
  assert(passed, `Unexpected HTTP status for ${method} ${path}`, payload);
  return { response, payload };
}

async function cleanup() {
  const ids = [
    ...new Set(
      [
        state.permissionId,
        state.moduleId,
        state.roleId,
        state.workspaceId,
        state.managedUserId,
        state.rootUserId,
        ...state.aggregateIds,
      ].filter(Boolean),
    ),
  ];
  if (ids.length) {
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: ids } },
    });
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { resourceId: { in: ids } },
          {
            userId: {
              in: [state.rootUserId, state.managedUserId].filter(Boolean),
            },
          },
        ],
      },
    });
  }
  if (state.workspaceId)
    await prisma.workspace.deleteMany({ where: { id: state.workspaceId } });
  await cleanupAuditBillingAccounts(
    prisma,
    [state.rootUserId, state.managedUserId].filter(Boolean),
  );
  if (state.managedUserId)
    await prisma.user.deleteMany({ where: { id: state.managedUserId } });
  if (state.roleId)
    await prisma.role.deleteMany({ where: { id: state.roleId } });
  if (state.permissionId)
    await prisma.permission.deleteMany({ where: { id: state.permissionId } });
  if (state.moduleId)
    await prisma.module.deleteMany({ where: { id: state.moduleId } });
  if (state.rootUserId)
    await prisma.user.deleteMany({ where: { id: state.rootUserId } });
}

async function main() {
  await cleanup();

  const corsPreflight = await request(
    'OPTIONS',
    '/az/roles/00000000-0000-0000-0000-000000000000/permissions',
    {
      headers: {
        Origin: 'http://localhost:3001',
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
      expected: [204],
    },
  );
  const allowedCorsMethods =
    corsPreflight.response.headers.get('access-control-allow-methods') ?? '';
  assert(
    allowedCorsMethods
      .split(',')
      .map((method) => method.trim())
      .includes('PUT'),
    'CORS preflight does not allow PUT',
    allowedCorsMethods,
  );

  await request('GET', '/az/users', { expected: [401] });

  const registered = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `sysaudit${runId}`,
      email: rootEmail,
      password,
      firstName: 'System',
      lastName: 'Audit',
    },
  });
  state.rootUserId = registered.payload.data.user.id;
  let rootAccess = registered.payload.data.tokens.accessToken;
  state.aggregateIds.push(registered.payload.data.tokens.sessionId);

  const createdWorkspace = await request('POST', '/az/workspaces', {
    token: rootAccess,
    expected: [201],
    body: {
      name: `System Audit Workspace ${runId}`,
      slug: `system-audit-${runId}`,
      type: 'COMPANY',
    },
  });
  state.workspaceId = createdWorkspace.payload.data.workspace.id;
  const listedWorkspaces = await request('GET', '/az/workspaces', {
    token: rootAccess,
  });
  assert(
    listedWorkspaces.payload.data.workspaces.some(
      (workspace) => workspace.id === state.workspaceId,
    ),
    'Created workspace is missing from owner list',
  );
  await request('GET', `/az/workspaces/${state.workspaceId}`, {
    token: rootAccess,
  });
  const updatedWorkspace = await request(
    'PATCH',
    `/az/workspaces/${state.workspaceId}`,
    {
      token: rootAccess,
      body: {
        name: `Updated System Audit Workspace ${runId}`,
        version: createdWorkspace.payload.data.workspace.version,
      },
    },
  );
  assert(
    updatedWorkspace.payload.data.workspace.version ===
      createdWorkspace.payload.data.workspace.version + 1,
    'Workspace version did not increment',
  );
  await request('PATCH', `/az/workspaces/${state.workspaceId}`, {
    token: rootAccess,
    body: {
      name: 'Stale workspace update',
      version: createdWorkspace.payload.data.workspace.version,
    },
    expected: [409],
  });
  await request('DELETE', `/az/workspaces/${state.workspaceId}`, {
    token: rootAccess,
  });
  const deletedWorkspaceList = await request(
    'GET',
    '/az/workspaces?includeDeleted=true',
    { token: rootAccess },
  );
  assert(
    deletedWorkspaceList.payload.data.workspaces.some(
      (workspace) => workspace.id === state.workspaceId && workspace.deletedAt,
    ),
    'Deleted workspace is missing from includeDeleted list',
  );
  await request('POST', `/az/workspaces/${state.workspaceId}/restore`, {
    token: rootAccess,
  });

  const meCustomer = await request('GET', '/az/auth/me', { token: rootAccess });
  assert(
    meCustomer.payload.data.user.roles.some((role) => role.code === 'CUSTOMER'),
    'Registered user did not receive default CUSTOMER role',
  );
  await request('GET', '/az/users', { token: rootAccess, expected: [403] });

  const rootRole = await prisma.role.findFirstOrThrow({
    where: { isRoot: true },
  });
  await prisma.userRole.create({
    data: {
      userId: state.rootUserId,
      roleId: rootRole.id,
      assignedBy: state.rootUserId,
    },
  });
  const meRoot = await request('GET', '/az/auth/me', { token: rootAccess });
  assert(
    meRoot.payload.data.user.permissions.length === 1 &&
      meRoot.payload.data.user.permissions[0] === '*',
    'Root wildcard permission is missing',
  );
  await request('GET', '/az/users?limit=10', { token: rootAccess });
  await request('PATCH', '/az/users/me/profile', {
    token: rootAccess,
    body: {
      firstName: 'System',
      lastName: 'Audit Updated',
      timezone: 'Asia/Baku',
      country: 'AZ',
      city: 'Baku',
    },
  });
  const profile = await request('GET', '/az/users/me/profile', {
    token: rootAccess,
  });
  assert(
    profile.payload.data.profile.lastName === 'Audit Updated',
    'Profile update was not persisted',
  );
  await request('PATCH', '/az/users/me/settings', {
    token: rootAccess,
    body: {
      language: 'ru',
      theme: 'dark',
      timezone: 'Asia/Baku',
      dateFormat: 'DD.MM.YYYY',
      timeFormat: '24h',
      currency: 'AZN',
    },
  });
  const settings = await request('GET', '/az/users/me/settings', {
    token: rootAccess,
  });
  assert(
    settings.payload.data.settings.theme === 'dark',
    'Settings update was not persisted',
  );
  await request('PATCH', '/az/users/me/notification-preferences', {
    token: rootAccess,
    body: {
      email: true,
      sms: false,
      push: true,
      marketing: false,
      security: true,
    },
  });
  const preferences = await request(
    'GET',
    '/az/users/me/notification-preferences',
    { token: rootAccess },
  );
  assert(
    preferences.payload.data.preferences.push === true,
    'Notification preferences were not persisted',
  );

  const secondLogin = await request('POST', '/en/auth/login', {
    body: {
      identifier: rootEmail,
      password,
      device: {
        fingerprint: `audit-device-${runId}`,
        platform: 'Windows',
        deviceType: 'desktop',
      },
    },
  });
  const secondAccess = secondLogin.payload.data.tokens.accessToken;
  const secondRefresh = secondLogin.payload.data.tokens.refreshToken;
  state.aggregateIds.push(secondLogin.payload.data.tokens.sessionId);
  const sessions = await request('GET', '/az/auth/sessions', {
    token: rootAccess,
  });
  assert(
    sessions.payload.data.sessions.length >= 2,
    'Expected at least two active sessions',
  );

  const rotated = await request('POST', '/ru/auth/refresh', {
    body: { refreshToken: secondRefresh },
  });
  state.aggregateIds.push(rotated.payload.data.tokens.sessionId);
  assert(
    rotated.payload.language === 'ru',
    'Refresh response language is not ru',
  );
  await request('POST', '/az/auth/refresh', {
    body: { refreshToken: secondRefresh },
    expected: [401],
  });
  await request('GET', '/az/auth/me', { token: secondAccess, expected: [401] });

  const revokedLogin = await request('POST', '/az/auth/login', {
    body: { identifier: rootEmail, password },
  });
  state.aggregateIds.push(revokedLogin.payload.data.tokens.sessionId);
  await request(
    'DELETE',
    `/az/auth/sessions/${revokedLogin.payload.data.tokens.sessionId}`,
    { token: rootAccess },
  );
  await request('GET', '/az/auth/me', {
    token: revokedLogin.payload.data.tokens.accessToken,
    expected: [401],
  });

  const logoutAllLogin = await request('POST', '/az/auth/login', {
    body: { identifier: rootEmail, password },
  });
  state.aggregateIds.push(logoutAllLogin.payload.data.tokens.sessionId);
  await request('POST', '/az/auth/logout-all', {
    token: logoutAllLogin.payload.data.tokens.accessToken,
  });
  await request('GET', '/az/auth/me', { token: rootAccess, expected: [401] });
  const afterLogoutAll = await request('POST', '/az/auth/login', {
    body: { identifier: rootEmail, password },
  });
  rootAccess = afterLogoutAll.payload.data.tokens.accessToken;
  state.aggregateIds.push(afterLogoutAll.payload.data.tokens.sessionId);

  const qrCreated = await request('POST', '/az/auth/qr/sessions', {
    expected: [201],
    body: {
      device: {
        fingerprint: `qr-browser-${runId}`,
        platform: 'Chrome',
        deviceType: 'desktop',
      },
    },
  });
  const qr = qrCreated.payload.data;
  state.aggregateIds.push(qr.challengeId);
  const challengeToken = new URL(qr.qrPayload).searchParams.get('token');
  assert(challengeToken, 'QR challenge token is missing');
  await request('GET', `/az/auth/qr/sessions/${qr.challengeId}/status`, {
    headers: { 'x-qr-browser-secret': 'invalid-secret' },
    expected: [401],
  });
  await request('POST', '/az/auth/qr/scan', {
    token: rootAccess,
    body: { challengeToken },
  });
  const qrScanned = await request(
    'GET',
    `/az/auth/qr/sessions/${qr.challengeId}/status`,
    { headers: { 'x-qr-browser-secret': qr.browserSecret } },
  );
  assert(
    qrScanned.payload.data.status === 'SCANNED',
    'QR status did not become SCANNED',
  );
  await request('POST', '/az/auth/qr/approve', {
    token: rootAccess,
    body: { challengeToken },
  });
  const qrExchange = await request('POST', '/az/auth/qr/exchange', {
    body: { challengeId: qr.challengeId, browserSecret: qr.browserSecret },
  });
  state.aggregateIds.push(qrExchange.payload.data.tokens.sessionId);
  await request('POST', '/az/auth/qr/exchange', {
    body: { challengeId: qr.challengeId, browserSecret: qr.browserSecret },
    expected: [404, 409],
  });
  await request('POST', '/az/auth/logout', {
    token: qrExchange.payload.data.tokens.accessToken,
    body: { refreshToken: qrExchange.payload.data.tokens.refreshToken },
  });

  const createdModule = await request('POST', '/az/modules', {
    token: rootAccess,
    expected: [201],
    body: {
      code: moduleCode,
      name: `Audit Probe ${runId}`,
      icon: 'shield',
      order: 9999,
    },
  });
  state.moduleId = createdModule.payload.data.module.id;
  await request('GET', `/az/modules/${state.moduleId}`, { token: rootAccess });
  const updatedModule = await request(
    'PATCH',
    `/az/modules/${state.moduleId}`,
    {
      token: rootAccess,
      body: {
        name: `Audit Probe Updated ${runId}`,
        order: 9998,
        version: createdModule.payload.data.module.version,
      },
    },
  );
  assert(
    updatedModule.payload.data.module.name.includes('Updated'),
    'Module update was not persisted',
  );
  await request('POST', '/az/permissions', {
    token: rootAccess,
    body: {
      moduleId: state.moduleId,
      code: `Wrong${runId}.View`,
      name: 'Wrong prefix',
    },
    expected: [400],
  });
  const createdPermission = await request('POST', '/az/permissions', {
    token: rootAccess,
    expected: [201],
    body: {
      moduleId: state.moduleId,
      code: `${moduleCode}.View`,
      name: 'View audit probe',
      group: 'System audit',
    },
  });
  state.permissionId = createdPermission.payload.data.permission.id;
  await request('GET', `/az/permissions/${state.permissionId}`, {
    token: rootAccess,
  });
  const updatedPermission = await request(
    'PATCH',
    `/az/permissions/${state.permissionId}`,
    {
      token: rootAccess,
      body: {
        name: 'View updated audit probe',
        description: 'Updated by system audit',
        version: createdPermission.payload.data.permission.version,
      },
    },
  );
  assert(
    updatedPermission.payload.data.permission.name.includes('updated'),
    'Permission update was not persisted',
  );

  const createdRole = await request('POST', '/az/roles', {
    token: rootAccess,
    expected: [201],
    body: {
      name: `Audit Operator ${runId}`,
      description: 'System API audit role',
      color: '#3b7ddd',
      priority: 250,
    },
  });
  state.roleId = createdRole.payload.data.role.id;
  let roleVersion = createdRole.payload.data.role.version;
  await request('GET', '/az/roles?limit=20', { token: rootAccess });
  await request('GET', `/az/roles/${state.roleId}`, { token: rootAccess });
  const updatedRole = await request('PATCH', `/az/roles/${state.roleId}`, {
    token: rootAccess,
    body: {
      description: 'Updated system API audit role',
      priority: 251,
      version: roleVersion,
    },
  });
  roleVersion = updatedRole.payload.data.role.version;
  const assignedCustom = await request(
    'PUT',
    `/az/roles/${state.roleId}/permissions`,
    {
      token: rootAccess,
      body: {
        permissionIds: [state.permissionId],
        version: roleVersion,
        reason: 'System API audit initial assignment',
      },
    },
  );
  roleVersion = assignedCustom.payload.data.version;
  await request('GET', `/az/roles/${state.roleId}/permissions`, {
    token: rootAccess,
  });
  await request('PUT', `/az/roles/${state.roleId}/permissions`, {
    token: rootAccess,
    body: {
      permissionIds: [state.permissionId],
      version: roleVersion - 1,
      reason: 'Expected stale version conflict',
    },
    expected: [409],
  });
  await request('PATCH', `/az/roles/${rootRole.id}`, {
    token: rootAccess,
    body: { name: 'Mutated Root', version: rootRole.version },
    expected: [403, 409],
  });
  await request('DELETE', `/az/roles/${rootRole.id}`, {
    token: rootAccess,
    expected: [403, 409],
  });

  const createdUser = await request('POST', '/az/users', {
    token: rootAccess,
    expected: [201],
    body: {
      username: `managedaudit${runId}`,
      email: managedEmail,
      password,
      firstName: 'Managed',
      lastName: 'Audit',
      roleIds: [state.roleId],
    },
  });
  state.managedUserId = createdUser.payload.data.user.id;
  await request('GET', `/az/users/${state.managedUserId}`, {
    token: rootAccess,
  });
  const updatedUser = await request(
    'PATCH',
    `/az/users/${state.managedUserId}`,
    {
      token: rootAccess,
      body: { firstName: 'Managed Updated', phoneNumber: '+994501234567' },
    },
  );
  assert(
    updatedUser.payload.data.user.profile.firstName === 'Managed Updated',
    'Managed user update was not persisted',
  );
  await request('PUT', `/az/users/${state.managedUserId}/roles`, {
    token: rootAccess,
    body: { roleIds: [state.roleId] },
  });
  const managedRoles = await request(
    'GET',
    `/az/users/${state.managedUserId}/roles`,
    { token: rootAccess },
  );
  assert(
    managedRoles.payload.data.roles.some((role) => role.id === state.roleId),
    'Managed user role assignment is missing',
  );
  const roleUsers = await request('GET', `/az/roles/${state.roleId}/users`, {
    token: rootAccess,
  });
  assert(
    roleUsers.payload.data.users.some(
      (user) => user.id === state.managedUserId,
    ),
    'Role user listing is missing managed user',
  );
  const managedLogin = await request('POST', '/az/auth/login', {
    body: { identifier: managedEmail, password },
  });
  const managedAccess = managedLogin.payload.data.tokens.accessToken;
  await request('GET', `/az/workspaces/${state.workspaceId}`, {
    token: managedAccess,
    expected: [404],
  });
  const managedMe = await request('GET', '/az/auth/me', {
    token: managedAccess,
  });
  assert(
    managedMe.payload.data.user.permissions.includes(`${moduleCode}.View`),
    'Custom permission is missing from managed user',
  );
  await request('GET', '/az/modules', {
    token: managedAccess,
    expected: [403],
  });

  const moduleViewList = await request(
    'GET',
    '/az/permissions?search=Modules.View&limit=10',
    { token: rootAccess },
  );
  const moduleView = moduleViewList.payload.data.permissions.find(
    (permission) => permission.code === 'Modules.View',
  );
  assert(moduleView, 'Modules.View seed permission was not found');
  const assignedModuleView = await request(
    'PUT',
    `/az/roles/${state.roleId}/permissions`,
    {
      token: rootAccess,
      body: {
        permissionIds: [state.permissionId, moduleView.id],
        version: roleVersion,
        reason: 'Verify authz cache invalidation',
      },
    },
  );
  roleVersion = assignedModuleView.payload.data.version;
  await request('GET', '/az/modules', { token: managedAccess });

  await request('POST', `/az/modules/${state.moduleId}/deactivate`, {
    token: rootAccess,
  });
  const managedAfterDeactivate = await request('GET', '/az/auth/me', {
    token: managedAccess,
  });
  assert(
    !managedAfterDeactivate.payload.data.user.permissions.includes(
      `${moduleCode}.View`,
    ),
    'Deactivated module permission remained effective',
  );
  await request('POST', `/az/modules/${state.moduleId}/activate`, {
    token: rootAccess,
  });
  const managedAfterActivate = await request('GET', '/az/auth/me', {
    token: managedAccess,
  });
  assert(
    managedAfterActivate.payload.data.user.permissions.includes(
      `${moduleCode}.View`,
    ),
    'Reactivated module permission did not become effective',
  );

  await request('POST', `/az/permissions/${state.permissionId}/deactivate`, {
    token: rootAccess,
  });
  const managedAfterPermissionDeactivate = await request('GET', '/az/auth/me', {
    token: managedAccess,
  });
  assert(
    !managedAfterPermissionDeactivate.payload.data.user.permissions.includes(
      `${moduleCode}.View`,
    ),
    'Deactivated permission remained effective',
  );
  await request('POST', `/az/permissions/${state.permissionId}/activate`, {
    token: rootAccess,
  });
  await request('POST', `/az/roles/${state.roleId}/deactivate`, {
    token: rootAccess,
  });
  const managedAfterRoleDeactivate = await request('GET', '/az/auth/me', {
    token: managedAccess,
  });
  assert(
    !managedAfterRoleDeactivate.payload.data.user.permissions.includes(
      `${moduleCode}.View`,
    ),
    'Deactivated role remained effective',
  );
  await request('POST', `/az/roles/${state.roleId}/activate`, {
    token: rootAccess,
  });

  await request('POST', `/az/users/${state.managedUserId}/lock`, {
    token: rootAccess,
    body: { reason: 'System API audit lock', durationMinutes: 5 },
  });
  await request('GET', '/az/auth/me', {
    token: managedAccess,
    expected: [401],
  });
  await request('POST', `/az/users/${state.managedUserId}/unlock`, {
    token: rootAccess,
  });

  await request('POST', `/az/users/${state.managedUserId}/deactivate`, {
    token: rootAccess,
  });
  await request('POST', '/az/auth/login', {
    body: { identifier: managedEmail, password },
    expected: [401, 403],
  });
  await request('POST', `/az/users/${state.managedUserId}/activate`, {
    token: rootAccess,
  });
  await request('DELETE', `/az/users/${state.managedUserId}`, {
    token: rootAccess,
  });
  await request('POST', '/az/auth/login', {
    body: { identifier: managedEmail, password },
    expected: [401, 403],
  });
  await request('POST', `/az/users/${state.managedUserId}/restore`, {
    token: rootAccess,
  });
  await request('POST', '/az/auth/login', {
    body: { identifier: managedEmail, password },
    expected: [401, 403],
  });
  await request('POST', `/az/users/${state.managedUserId}/activate`, {
    token: rootAccess,
  });

  const managedAfterRestore = await request('POST', '/az/auth/login', {
    body: { identifier: managedEmail, password },
  });
  state.aggregateIds.push(managedAfterRestore.payload.data.tokens.sessionId);
  const changedPassword = 'SystemAudit456!';
  await request('POST', '/az/auth/change-password', {
    token: managedAfterRestore.payload.data.tokens.accessToken,
    body: { currentPassword: password, newPassword: changedPassword },
  });
  await request('POST', '/az/auth/login', {
    body: { identifier: managedEmail, password },
    expected: [401],
  });
  const managedNewPasswordLogin = await request('POST', '/az/auth/login', {
    body: { identifier: managedEmail, password: changedPassword },
  });
  state.aggregateIds.push(
    managedNewPasswordLogin.payload.data.tokens.sessionId,
  );

  const twoFactorSetup = await request('POST', '/az/auth/2fa/setup', {
    token: rootAccess,
  });
  const twoFactorSecret = twoFactorSetup.payload.data.secret;
  const enabledFactor = await request('POST', '/az/auth/2fa/enable', {
    token: rootAccess,
    body: { code: authenticator.generate(twoFactorSecret) },
  });
  assert(
    enabledFactor.payload.data.recoveryCodes.length > 0,
    '2FA recovery codes were not returned',
  );
  const challengedLogin = await request('POST', '/az/auth/login', {
    body: { identifier: rootEmail, password },
  });
  assert(
    challengedLogin.payload.data.requiresTwoFactor === true,
    'Login did not require 2FA after enable',
  );
  const loginTotp = authenticator.generate(twoFactorSecret);
  const verifiedFactor = await request('POST', '/az/auth/2fa/login-verify', {
    body: {
      challengeToken: challengedLogin.payload.data.challengeToken,
      code: loginTotp,
    },
  });
  rootAccess = verifiedFactor.payload.data.tokens.accessToken;
  state.aggregateIds.push(verifiedFactor.payload.data.tokens.sessionId);
  const recoveryRegenerationTotp = await waitForNextTotp(
    twoFactorSecret,
    loginTotp,
  );
  const regeneratedRecovery = await request(
    'POST',
    '/az/auth/2fa/recovery-codes/regenerate',
    { token: rootAccess, body: { password, code: recoveryRegenerationTotp } },
  );
  assert(
    regeneratedRecovery.payload.data.recoveryCodes.length > 0,
    'Regenerated 2FA recovery codes were not returned',
  );
  await request('POST', '/az/auth/2fa/disable', {
    token: rootAccess,
    body: { password, code: regeneratedRecovery.payload.data.recoveryCodes[0] },
  });
  const normalLogin = await request('POST', '/az/auth/login', {
    body: { identifier: rootEmail, password },
  });
  assert(
    !normalLogin.payload.data.requiresTwoFactor,
    'Login still required 2FA after disable',
  );
  rootAccess = normalLogin.payload.data.tokens.accessToken;
  state.aggregateIds.push(normalLogin.payload.data.tokens.sessionId);

  const audit = await request('GET', '/az/auth/audit?limit=100', {
    token: rootAccess,
  });
  assert(audit.payload.data.events.length > 0, 'Auth audit returned no events');
  const outboxCount = await prisma.outboxEvent.count({
    where: {
      aggregateId: {
        in: [
          state.rootUserId,
          state.managedUserId,
          state.roleId,
          state.moduleId,
          state.permissionId,
          state.workspaceId,
        ],
      },
    },
  });
  const auditCount = await prisma.auditLog.count({
    where: {
      OR: [
        { userId: state.rootUserId },
        {
          resourceId: {
            in: [
              state.managedUserId,
              state.roleId,
              state.moduleId,
              state.permissionId,
              state.workspaceId,
            ],
          },
        },
      ],
    },
  });
  assert(outboxCount >= 8, 'Expected transactional outbox events', {
    outboxCount,
  });
  assert(auditCount >= 8, 'Expected audit records', { auditCount });

  await request('POST', '/az/auth/logout', {
    token: rootAccess,
    body: { refreshToken: normalLogin.payload.data.tokens.refreshToken },
  });
  await request('GET', '/az/auth/me', { token: rootAccess, expected: [401] });
  console.log(
    `SUMMARY ${checks.filter((check) => check.passed).length}/${checks.length} HTTP checks passed; audit=${auditCount}; outbox=${outboxCount}`,
  );
}

try {
  await main();
} finally {
  await cleanup();
  await prisma.$disconnect();
}
