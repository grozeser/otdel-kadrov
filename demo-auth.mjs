import { randomBytes } from 'node:crypto'
import { clientDemos } from './demo-data.mjs'

const accounts = new Map([
  ...Object.entries(clientDemos).map(([id, profile]) => [id, { id, name: profile.name, role: 'client', url: '/?demo=' + id + '#request' }]),
  ['manager', { id: 'manager', name: 'Елена · менеджер', role: 'staff', url: '/cabinet?view=new' }],
  ['consultant', { id: 'consultant', name: 'Михаил · консультант', role: 'staff', url: '/cabinet?view=active' }],
])
const lifetime = 8 * 60 * 60
const sessions = new Map()
const cookie = 'ok_demo_session'

function sessionKey(req) {
  return req.headers.cookie?.match(/(?:^|;\s*)ok_demo_session=([\w-]{32})(?:;|$)/)?.[1]
}

export function demoAccount(req) {
  const key = sessionKey(req)
  const session = sessions.get(key)
  if (session?.expires > Date.now()) return session.account
  sessions.delete(key)
  return null
}

export function sameOrigin(req) {
  const { origin, host } = req.headers
  return req.headers['sec-fetch-site'] !== 'cross-site' &&
    (!origin || origin === 'http://' + host || origin === 'https://' + host)
}

function writeCookie(req, res, key, age) {
  const secure = req.socket.encrypted ? '; Secure' : ''
  res.setHeader('Set-Cookie', cookie + '=' + key + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + secure)
}

export function signInDemo(req, res, id) {
  const account = accounts.get(id)
  if (!account) return null
  sessions.delete(sessionKey(req))
  for (const [key, session] of sessions) {
    if (session.expires <= Date.now()) sessions.delete(key)
  }
  if (sessions.size >= 1000) sessions.delete(sessions.keys().next().value)
  const key = randomBytes(24).toString('base64url')
  sessions.set(key, { account, expires: Date.now() + lifetime * 1000 })
  writeCookie(req, res, key, lifetime)
  return account
}

export function signOutDemo(req, res) {
  sessions.delete(sessionKey(req))
  writeCookie(req, res, '', 0)
}
