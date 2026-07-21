import 'dotenv/config'
import { io } from 'socket.io-client'

const apiUrl = process.env.NOTIFICATION_AUDIT_API_URL ?? 'http://127.0.0.1:3000/api'
const socketUrl = process.env.NOTIFICATION_AUDIT_SOCKET_URL ?? apiUrl.replace(/\/api\/?$/, '')
const identifier = process.env.NOTIFICATION_AUDIT_IDENTIFIER ?? process.env.LOCAL_ROOT_EMAIL ?? 'root@smartweb.local'
const password = process.env.NOTIFICATION_AUDIT_PASSWORD ?? process.env.LOCAL_ROOT_PASSWORD ?? 'SmartWebRoot123!'

async function request(path, token, options = {}) {
  const response = await fetch(`${apiUrl}/az${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...options.headers },
  })
  const payload = await response.json()
  if (!response.ok) throw new Error(`${options.method ?? 'GET'} ${path} failed: ${response.status} ${payload.message ?? ''}`)
  return payload
}

function waitForNotification(socket, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for notification event')), timeout)
    const handler = (event) => {
      if (event?.type !== 'platform.notification.created.v1') return
      clearTimeout(timer)
      socket.off('domain:event', handler)
      resolve(event)
    }
    socket.on('domain:event', handler)
  })
}

const login = await request('/auth/login', null, { method: 'POST', body: JSON.stringify({ identifier, password }) })
const token = login.data.tokens.accessToken
const me = await request('/auth/me', token)
const socket = io(`${socketUrl}/live`, { path: '/api/socket.io', auth: { token }, transports: ['websocket'], reconnection: false })

try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket connection timed out')), 6000)
    socket.once('live:ready', () => { clearTimeout(timer); resolve() })
  })
  const payload = {
    title: 'Notification audit',
    message: 'API, outbox and WebSocket delivery audit.',
    type: 'SYSTEM',
    audience: 'SELECTED',
    userIds: [me.data.user.id],
    actionUrl: '/admin/notifications',
  }
  const sent = await request('/notifications/admin/send', token, { method: 'POST', body: JSON.stringify(payload) })
  await waitForNotification(socket)
  const list = await request('/notifications?limit=20&unreadOnly=true', token)
  const recipient = list.data.notifications.find((item) => item.notificationId === sent.data.notification.id)
  if (!recipient) throw new Error('Sent notification was not returned in unread list')
  const read = await request(`/notifications/${recipient.id}/read`, token, { method: 'PATCH' })
  if (!read.data.notification.readAt) throw new Error('Notification was not marked as read')
  console.log('PASS notification send, persistence, live delivery and read flow')
} finally {
  socket.disconnect()
}
