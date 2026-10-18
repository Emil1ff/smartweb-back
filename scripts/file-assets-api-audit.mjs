import 'dotenv/config'
import { rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs'

const baseUrl = process.env.FILE_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api'
const runId = Date.now().toString().slice(-9)
const password = 'FileAudit123!'
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL ?? 'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  }),
})
const state = {
  users: [],
  workspaceIds: [],
  applicationIds: [],
  aggregateIds: [],
}
const checks = []

function assert(condition, message, details) {
  if (!condition) throw new Error(`${message}${details ? `: ${JSON.stringify(details)}` : ''}`)
}

async function request(method, path, { token, body, rawBody, expected = [200] } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'x-request-id': `file-audit-${runId}`,
    },
    ...(body ? { body: JSON.stringify(body) } : rawBody ? { body: rawBody } : {}),
  })
  const contentType = response.headers.get('content-type') ?? ''
  const payload = contentType.includes('application/json')
    ? await response.json()
    : Buffer.from(await response.arrayBuffer())
  const passed = expected.includes(response.status)
  checks.push({ method, path, status: response.status, passed })
  console.log(`${passed ? 'PASS' : 'FAIL'} ${method.padEnd(6)} ${String(response.status).padEnd(3)} ${path}`)
  assert(passed, `Unexpected HTTP status for ${method} ${path}`, payload)
  return { status: response.status, payload, headers: response.headers }
}

async function register(label) {
  const email = `file.${label}.${runId}@example.test`
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `file${label}${runId}`,
      email,
      password,
      firstName: 'File',
      lastName: label,
    },
  })
  const user = result.payload.data.user
  state.users.push(user.id)
  state.aggregateIds.push(result.payload.data.tokens.sessionId)
  return { id: user.id, email, token: result.payload.data.tokens.accessToken }
}

async function createApplication(token, workspaceId, label) {
  const result = await request('POST', `/az/workspaces/${workspaceId}/applications`, {
    token,
    expected: [201],
    body: {
      name: `Files ${label} ${runId}`,
      slug: `files-${label}-${runId}`,
      panelName: 'Main',
    },
  })
  const application = result.payload.data.application
  state.applicationIds.push(application.id)
  state.aggregateIds.push(application.id)
  const modelResult = await request('POST', `/az/applications/${application.id}/models`, {
    token,
    expected: [201],
    body: {
      key: 'profile',
      name: 'Profile',
      pluralName: 'Profiles',
      fields: [{ key: 'avatar', label: 'Avatar', type: 'IMAGE' }],
    },
  })
  const draft = await request('GET', `/az/applications/${application.id}/draft`, { token })
  await request('POST', `/az/applications/${application.id}/publish`, {
    token,
    expected: [201],
    body: { expectedRevision: draft.payload.data.draft.revision },
  })
  return { application, model: modelResult.payload.data.model }
}

function form(content, type, name, fields = {}) {
  const data = new FormData()
  data.append('file', new Blob([content], { type }), name)
  for (const [key, value] of Object.entries(fields)) data.append(key, value)
  return data
}

async function cleanup() {
  if (state.workspaceIds.length)
    await prisma.workspace.deleteMany({
      where: { id: { in: state.workspaceIds } },
    })
  for (const applicationId of state.applicationIds)
    await rm(resolve(process.env.FILE_STORAGE_ROOT ?? '.storage/files', applicationId), {
      recursive: true,
      force: true,
    })
  const ids = [...new Set([...state.aggregateIds, ...state.users])]
  if (ids.length)
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: ids } },
    })
  if (state.users.length) {
    await prisma.auditLog.deleteMany({
      where: { userId: { in: state.users } },
    })
    await cleanupAuditBillingAccounts(prisma, state.users)
    await prisma.user.deleteMany({ where: { id: { in: state.users } } })
  }
}

async function main() {
  const owner = await register('owner')
  const outsider = await register('outsider')
  await grantAuditPlan(prisma, owner.id)
  const workspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `File audit ${runId}`,
      slug: `file-audit-${runId}`,
      type: 'PERSONAL',
    },
  })
  const primaryWorkspaceId = workspace.payload.data.workspace.id
  state.workspaceIds.push(primaryWorkspaceId)
  state.aggregateIds.push(primaryWorkspaceId)
  const secondaryWorkspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `File isolation audit ${runId}`,
      slug: `file-isolation-audit-${runId}`,
      type: 'COMPANY',
    },
  })
  const secondaryWorkspaceId = secondaryWorkspace.payload.data.workspace.id
  state.workspaceIds.push(secondaryWorkspaceId)
  state.aggregateIds.push(secondaryWorkspaceId)
  const primary = await createApplication(owner.token, primaryWorkspaceId, 'primary')
  const secondary = await createApplication(owner.token, secondaryWorkspaceId, 'secondary')
  const appId = primary.application.id
  const assetPath = `/az/applications/${appId}/assets`

  await request('GET', assetPath, { token: outsider.token, expected: [404] })
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const upload = await request('POST', assetPath, {
    token: owner.token,
    expected: [201],
    rawBody: form(png, 'image/png', 'avatar.png', {
      modelKey: 'profile',
      fieldKey: 'avatar',
    }),
  })
  const asset = upload.payload.data.asset
  state.aggregateIds.push(asset.id)
  assert(asset.mimeType === 'image/png' && asset.sizeBytes === String(png.length), 'Asset metadata is invalid')
  const invitation = await request('POST', `/az/applications/${appId}/invitations`, {
    token: owner.token,
    expected: [201],
    body: { email: outsider.email, expiresInHours: 1 },
  })
  state.aggregateIds.push(invitation.payload.data.invitation.id)
  await request('POST', '/az/application-invitations/accept', {
    token: outsider.token,
    body: { token: invitation.payload.data.invitation.token },
  })
  const privateList = await request('GET', assetPath, {
    token: outsider.token,
  })
  assert(privateList.payload.data.assets.length === 0, 'Private asset leaked to another application member')
  await request('GET', `${assetPath}/${asset.id}`, {
    token: outsider.token,
    expected: [404],
  })

  await request('POST', assetPath, {
    token: owner.token,
    expected: [400],
    rawBody: form(Buffer.from('not a png'), 'image/png', 'fake.png'),
  })
  await request('POST', assetPath, {
    token: owner.token,
    expected: [400],
    rawBody: form(Buffer.from('EICAR-STANDARD-ANTIVIRUS-TEST-FILE'), 'text/plain', 'virus.txt'),
  })
  await request('POST', assetPath, {
    token: owner.token,
    expected: [409],
    rawBody: form(Buffer.alloc(10 * 1024 * 1024, 0x61), 'text/plain', 'quota-limit.txt'),
  })
  const listed = await request('GET', assetPath, { token: owner.token })
  assert(listed.payload.data.assets.length === 1, 'Rejected files were persisted')
  await request('GET', `${assetPath}/${asset.id}`, { token: owner.token })

  const access = await request('POST', `${assetPath}/${asset.id}/access-url`, {
    token: owner.token,
    body: { ttlSeconds: 60 },
  })
  const content = await request('GET', access.payload.data.url.replace(/^\/api/, ''), {})
  assert(Buffer.compare(content.payload, png) === 0, 'Signed download content differs from upload')
  assert(content.headers.get('content-type') === 'image/png', 'Signed download MIME is invalid')
  await request('GET', access.payload.data.url.replace(appId, secondary.application.id).replace(/^\/api/, ''), {
    expected: [401],
  })

  await request('POST', `/az/applications/${secondary.application.id}/data/profile`, {
    token: owner.token,
    expected: [400],
    body: { data: { avatar: asset.id } },
  })
  const recordResult = await request('POST', `/az/applications/${appId}/data/profile`, {
    token: owner.token,
    expected: [201],
    body: { data: { avatar: asset.id } },
  })
  let record = recordResult.payload.data.record
  state.aggregateIds.push(record.id)
  assert(
    (await prisma.fileAssetReference.count({
      where: { assetId: asset.id },
    })) === 1,
    'Asset reference was not created',
  )
  await request('DELETE', `${assetPath}/${asset.id}`, {
    token: owner.token,
    expected: [409],
    body: { version: asset.version },
  })
  const updated = await request('PATCH', `/az/applications/${appId}/data/profile/${record.id}`, {
    token: owner.token,
    body: { data: { avatar: null }, version: record.version },
  })
  record = updated.payload.data.record
  assert(
    (await prisma.fileAssetReference.count({
      where: { assetId: asset.id },
    })) === 0,
    'Asset reference was not removed',
  )
  await request('DELETE', `${assetPath}/${asset.id}`, {
    token: owner.token,
    expected: [409],
    body: { version: asset.version + 1 },
  })
  await request('DELETE', `${assetPath}/${asset.id}`, {
    token: owner.token,
    body: { version: asset.version },
  })
  await request('GET', access.payload.data.url.replace(/^\/api/, ''), {
    expected: [404],
  })

  const auditCount = await prisma.auditLog.count({
    where: {
      applicationId: appId,
      resource: 'FileAsset',
      resourceId: asset.id,
    },
  })
  const outboxCount = await prisma.outboxEvent.count({
    where: { aggregateId: asset.id },
  })
  assert(auditCount === 2 && outboxCount === 2, 'File audit/outbox lifecycle is incomplete')
  console.log(`\nFile assets API audit passed: ${checks.length}/${checks.length}`)
}

try {
  await main()
} catch (error) {
  console.error(`\nFile assets API audit failed: ${error instanceof Error ? error.stack : error}`)
  process.exitCode = 1
} finally {
  try {
    await cleanup()
  } finally {
    await prisma.$disconnect()
  }
}
