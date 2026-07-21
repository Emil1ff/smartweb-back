import 'dotenv/config'
import { io } from 'socket.io-client'

const apiUrl = process.env.LIVE_AUDIT_API_URL ?? 'http://127.0.0.1:3000/api'
const socketUrl = process.env.LIVE_AUDIT_SOCKET_URL ?? apiUrl.replace(/\/api\/?$/, '')
const identifier = process.env.LIVE_AUDIT_IDENTIFIER ?? process.env.LOCAL_ROOT_EMAIL ?? 'root@smartweb.local'
const password = process.env.LIVE_AUDIT_PASSWORD ?? process.env.LOCAL_ROOT_PASSWORD ?? 'SmartWebRoot123!'

if (process.env.NODE_ENV === 'production' && (!process.env.LIVE_AUDIT_IDENTIFIER || !process.env.LIVE_AUDIT_PASSWORD)) {
  throw new Error('Production audit requires explicit LIVE_AUDIT_IDENTIFIER and LIVE_AUDIT_PASSWORD.')
}

async function login() {
  const response = await fetch(`${apiUrl}/az/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  })
  const payload = await response.json()
  if (!response.ok) throw new Error(`Login failed with HTTP ${response.status}`)
  return payload.data.tokens
}

async function logout(tokens) {
  return fetch(`${apiUrl}/az/auth/logout`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${tokens.accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ refreshToken: tokens.refreshToken }),
  })
}

function waitFor(socket, event, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeout)
    socket.once(event, (payload) => {
      clearTimeout(timer)
      resolve(payload)
    })
  })
}

async function verifyRejectedConnection() {
  const socket = io(`${socketUrl}/live`, {
    path: '/api/socket.io',
    auth: { token: 'invalid-token' },
    transports: ['websocket'],
    reconnection: false,
  })
  try {
    const error = await waitFor(socket, 'live:error')
    if (error?.code !== 'LIVE_AUTH_INVALID') throw new Error('Unexpected unauthorized socket response')
    console.log('PASS unauthorized live connection rejected')
  } finally {
    socket.disconnect()
  }
}

async function verifyAuthenticatedEvent() {
  const tokens = await login()
  const socket = io(`${socketUrl}/live`, {
    path: '/api/socket.io',
    auth: { token: tokens.accessToken },
    transports: ['websocket'],
    reconnection: false,
  })
  try {
    await waitFor(socket, 'live:ready')
    console.log('PASS authenticated live connection ready')
    const domainEvent = waitFor(socket, 'domain:event', 8000)
    const eventTokens = await login()
    const event = await domainEvent
    if (event?.type !== 'iam.auth.login_succeeded.v1') {
      throw new Error(`Unexpected domain event: ${event?.type ?? 'missing'}`)
    }
    console.log('PASS outbox event delivered live')
    const disconnected = waitFor(socket, 'disconnect', 8000)
    const logoutResponse = await logout(tokens)
    if (!logoutResponse.ok) throw new Error(`Logout failed with HTTP ${logoutResponse.status}`)
    const reason = await disconnected
    if (reason !== 'io server disconnect') throw new Error(`Unexpected disconnect reason: ${reason}`)
    console.log('PASS revoked session disconnected live')
    const cleanupResponse = await logout(eventTokens)
    if (!cleanupResponse.ok) throw new Error(`Audit cleanup failed with HTTP ${cleanupResponse.status}`)
  } finally {
    socket.disconnect()
  }
}

await verifyRejectedConnection()
await verifyAuthenticatedEvent()
