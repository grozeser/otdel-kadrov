import { createServer } from 'node:http'
import { timingSafeEqual, randomBytes, createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { consultation } from './consultation.mjs'
import { cabinetDemos } from './demo-data.mjs'
import { demoAccount, sameOrigin, signInDemo, signOutDemo } from './demo-auth.mjs'

const dataDir = new URL('./data/', import.meta.url)
mkdirSync(dataDir, { recursive: true })
const db = new DatabaseSync(new URL('demo.sqlite', dataDir))
db.exec(`CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY,
  nonce TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  channel TEXT NOT NULL,
  contact TEXT NOT NULL,
  service TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)`)
db.exec('PRAGMA busy_timeout = 5000')
db.exec('BEGIN IMMEDIATE')
try {
  const columns = db.prepare('PRAGMA table_info(requests)').all()
  if (!columns.some(column => column.name === 'status')) {
    db.exec("ALTER TABLE requests ADD COLUMN status TEXT NOT NULL DEFAULT 'new'")
  }
  if (!columns.some(column => column.name === 'demo_owner')) db.exec('ALTER TABLE requests ADD COLUMN demo_owner TEXT')
  if (!columns.some(column => column.name === 'updated_by')) db.exec('ALTER TABLE requests ADD COLUMN updated_by TEXT')
  if (!columns.some(column => column.name === 'revision')) {
    db.exec('ALTER TABLE requests ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
  }
  db.exec(`CREATE TABLE IF NOT EXISTS progress (
    request_id INTEGER NOT NULL REFERENCES requests(id),
    revision INTEGER NOT NULL,
    author TEXT NOT NULL,
    status TEXT NOT NULL,
    summary TEXT NOT NULL,
    posted TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (request_id, revision)
  )`)
  db.exec('COMMIT')
} catch (error) {
  db.exec('ROLLBACK')
  throw error
}
function seedDemo() {
  const insert = db.prepare('INSERT INTO requests (nonce, name, channel, contact, service, message, status) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(nonce) DO NOTHING')
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const [index, [name, service, message, status]] of cabinetDemos.entries()) {
      insert.run('demo-staff-' + index, name, 'Почта', 'sample-' + (index + 1) + '@example.com', service, message, status)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

const demoEnabled = process.argv.includes('--demo')
if (demoEnabled || process.argv.includes('--seed-demo')) seedDemo()
if (process.argv.includes('--seed-demo')) {
  db.close()
  console.log('Демонстрационные заявки добавлены. Существующие заявки и их статусы сохранены.')
  process.exit(0)
}

const add = db.prepare('INSERT INTO requests (nonce, name, channel, contact, service, message, demo_owner) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(nonce) DO NOTHING')
const find = db.prepare('SELECT id, demo_owner FROM requests WHERE nonce = ?')
const onlyDemo = "(demo_owner IS NOT NULL OR nonce LIKE 'demo-staff-%')"
const workflow = consultation(db, onlyDemo)
const inboxQuery = 'SELECT id, name, channel, contact, service, message, created_at, status, revision, updated_by FROM requests'
const list = db.prepare(inboxQuery + ' ORDER BY id DESC LIMIT 100')
const listDemo = db.prepare(inboxQuery + ' WHERE ' + onlyDemo + ' ORDER BY id DESC LIMIT 100')
const listMine = db.prepare('SELECT id, service, message, created_at, status, revision FROM requests WHERE demo_owner = ? ORDER BY id DESC LIMIT 50')
const history = db.prepare('SELECT * FROM progress WHERE request_id = ? ORDER BY revision DESC')
const append = db.prepare('INSERT INTO progress (request_id, revision, author, status, summary) VALUES (?, ?, ?, ?, ?)')
const revisionOf = db.prepare('SELECT revision FROM requests WHERE id = ?')
const demoRevision = db.prepare('SELECT revision FROM requests WHERE id = ? AND ' + onlyDemo)
const updateStatus = db.prepare('UPDATE requests SET status = ?, updated_by = ?, revision = revision + 1 WHERE id = ?')
function withHistory(rows) {
  return rows.map(row => ({ ...row, history: history.all(row.id) }))
}
const statuses = new Set(['new', 'active', 'done'])
const password = process.env.ADMIN_PASSWORD || randomBytes(18).toString('base64url')
const expected = Buffer.from('Basic ' + Buffer.from('admin:' + password).toString('base64'))
const pages = new Map(Object.entries({
  '/': ['index.html', 'text/html'],
  '/demo': ['demo.html', 'text/html'],
  '/demo-data.mjs': ['demo-data.mjs', 'text/javascript'],
  '/cabinet': ['cabinet.html', 'text/html'],
  '/my': ['my.html', 'text/html'],
  '/workflow.js': ['workflow.js', 'text/javascript'],
  '/diagnosis.mjs': ['diagnosis.mjs', 'text/javascript'],
  '/ui.js': ['ui.js', 'text/javascript'],
  '/my.js': ['my.js', 'text/javascript'],
  '/favicon.ico': ['favicon.png', 'image/png'],
  '/favicon.png': ['favicon.png', 'image/png'],
  '/hero-mobile.webp': ['hero-mobile.webp', 'image/webp'],
  '/hero.webp': ['hero.webp', 'image/webp'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/cabinet.js': ['cabinet.js', 'text/javascript'],
}))
const cachedAssets = new Map()
const services = new Set(['', 'Подбор персонала', 'Адаптация сотрудников', 'Кадровый аудит'])
const channels = {
  'Телефон': /^\+?[\d ()-]{7,24}$/,
  'Почта': /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  'Telegram': /^@[a-z0-9_]{5,32}$/i,
}

function reply(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}

function isAdmin(req) {
  const supplied = Buffer.from(req.headers.authorization || '')
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

async function readJson(req, res) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    return reply(res, 415, { message: 'Отправьте форму со страницы сайта.' })
  }
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    raw += chunk
    if (Buffer.byteLength(raw) > 16000) return reply(res, 413, { message: 'Сократите описание задачи.' })
  }
  let input
  try { input = JSON.parse(raw) } catch { return reply(res, 400, { message: 'Обновите страницу и повторите отправку.' }) }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    reply(res, 400, { message: 'Укажите данные запроса.' })
    return
  }
  return input
}

async function submit(req, res, account) {
  const input = await readJson(req, res)
  if (!input) return
  const clean = field => typeof input?.[field] === 'string' ? input[field].trim() : ''
  const [nonce, name, channel, contact, service, message] = ['nonce', 'name', 'channel', 'contact', 'service', 'message'].map(clean)
  if (!/^[\da-f-]{36}$/i.test(nonce)) return reply(res, 400, { message: 'Обновите страницу и повторите отправку.' })
  if (!name || name.length > 80) return reply(res, 422, { field: 'name', message: 'Введите имя длиной до 80 символов.' })
  if (!Object.hasOwn(channels, channel) || !channels[channel].test(contact) || contact.length > 120 || (channel === 'Телефон' && contact.replace(/\D/g, '').length < 7)) {
    return reply(res, 422, { field: 'contact', message: 'Проверьте контакт для выбранного способа связи.' })
  }
  if (!services.has(service)) return reply(res, 422, { field: 'service', message: 'Выберите направление из списка.' })
  if (!message || message.length > 1000) return reply(res, 422, { field: 'message', message: 'Опишите задачу в пределах 1000 символов.' })
  if (input.demo !== true) return reply(res, 422, { field: 'demo', message: 'Подтвердите, что используете тестовые данные.' })
  const owner = account?.role === 'client' ? account.id : demoEnabled ? 'guest' : null
  add.run(nonce, name, channel, contact, service, message, owner)
  const saved = find.get(nonce)
  if (saved.demo_owner !== owner) return reply(res, 409, { message: 'Профиль сменился. Обновите страницу и повторите отправку.' })
  return reply(res, 201, { id: saved.id })
}

async function changeStatus(req, res, staff, admin) {
  const input = await readJson(req, res)
  if (!input) return
  if (!Number.isSafeInteger(input.id) || input.id < 1 || !statuses.has(input.status)) {
    return reply(res, 422, { message: 'Проверьте номер и статус заявки.' })
  }
  const summary = typeof input.summary === 'string' ? input.summary.trim() : ''
  if (summary.length > 2000) return reply(res, 422, { message: 'Сократите ответ до 2000 символов.' })
  const author = admin ? 'Администратор' : staff.name
  db.exec('BEGIN IMMEDIATE')
  try {
    const current = (admin ? revisionOf : demoRevision).get(input.id)
    if (!current || (input.revision !== undefined && current.revision !== input.revision)) {
      db.exec('ROLLBACK')
      return reply(res, current ? 409 : 404, { message: current ? 'Заявка уже изменилась. Обновите список.' : 'Заявка не найдена.' })
    }
    updateStatus.run(input.status, author, input.id)
    append.run(input.id, current.revision + 1, author, input.status, summary)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  const result = { id: input.id, status: input.status }
  if (input.revision !== undefined) {
    result.history = history.all(input.id)
    result.revision = result.history[0].revision
    result.updatedBy = author
  }
  return reply(res, 200, result)
}

const server = createServer({ requestTimeout: 20000, headersTimeout: 10000 }, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
  const path = req.url.split('?')[0]
  const account = demoEnabled ? demoAccount(req) : null
  const admin = isAdmin(req)
  if (path === '/cabinet' || path === '/api/inbox') {
    if (account?.role === 'client' && !admin) return reply(res, 403, { message: 'Кабинет команды доступен сотрудникам.' })
    if (!admin && account?.role !== 'staff') {
      res.setHeader('WWW-Authenticate', 'Basic realm="Otdel Kadrov Demo", charset="UTF-8"')
      return reply(res, 401, { message: 'Войдите в кабинет.' })
    }
  }
  try {
    if (['POST', 'PATCH'].includes(req.method) && !sameOrigin(req)) return reply(res, 403, { message: 'Повторите действие со страницы сайта.' })
    if (req.method === 'POST' && path === '/api/demo/session' && demoEnabled) {
      const input = await readJson(req, res)
      if (!input) return
      const profile = signInDemo(req, res, input.id)
      return profile ? reply(res, 200, profile) : reply(res, 422, { message: 'Выберите один из пяти демопрофилей.' })
    }
    if (req.method === 'POST' && path === '/api/demo/logout') {
      signOutDemo(req, res)
      return reply(res, 200, {})
    }
    if (req.method === 'GET' && path === '/api/demo/session') return reply(res, 200, { enabled: demoEnabled, account })
    if (req.method === 'GET' && path === '/api/my') {
      return account?.role === 'client' ? reply(res, 200, withHistory(listMine.all(account.id))) : reply(res, 403, { message: 'Войдите как демо-клиент.' })
    }
    if (req.method === 'GET' && path === '/api/analytics') {
      return (admin || account?.role === 'staff')
        ? reply(res, 200, workflow.analytics(admin))
        : reply(res, 403, { message: 'Аналитика доступна сотрудникам.' })
    }
    const workRoute = path.match(/^\/api\/work\/(\d+)$/)
    if (workRoute && ['GET', 'POST'].includes(req.method)) {
      const id = Number(workRoute[1])
      const role = workflow.access(id, account, admin)
      if (!role) return reply(res, 404, { message: 'Обращение недоступно.' })
      if (req.method === 'GET') return reply(res, 200, workflow.detail(id, role))
      const input = await readJson(req, res)
      if (!input) return
      db.exec('BEGIN IMMEDIATE')
      let outcome
      try {
        outcome = workflow.write(id, role, admin ? 'Администратор' : account.name, input)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      return reply(res, outcome.status || 200, outcome)
    }
    if (req.method === 'POST' && path === '/api/requests') return await submit(req, res, account)
    if (req.method === 'PATCH' && path === '/api/inbox') return await changeStatus(req, res, account, admin)
    if (req.method === 'GET' && path === '/api/inbox') return reply(res, 200, withHistory((admin ? list : listDemo).all()))
    if ((req.method === 'GET' || req.method === 'HEAD') && pages.has(path)) {
      const [file, type] = pages.get(path)
      let body
      if (!type.startsWith('text/html')) {
        let asset = cachedAssets.get(path)
        if (!asset) {
          const content = readFileSync(new URL(file, import.meta.url))
          asset = { content, tag: '"' + createHash('sha256').update(content).digest('base64url') + '"' }
          cachedAssets.set(path, asset)
        }
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
        res.setHeader('ETag', asset.tag)
        if (req.headers['if-none-match'] === asset.tag) {
          res.writeHead(304)
          return res.end()
        }
        body = asset.content
      } else {
        body = readFileSync(new URL(file, import.meta.url))
      }
      res.writeHead(200, {
        'Content-Type': type.startsWith('image/') ? type : type + '; charset=utf-8',
        'Content-Length': body.length,
      })
      return res.end(req.method === 'HEAD' ? undefined : body)
    }
    return reply(res, 404, { message: 'Страница не найдена.' })
  } catch (error) {
    console.error(error)
    if (!res.headersSent) reply(res, 500, { message: 'Сервис временно недоступен. Повторите попытку.' })
  }
})

server.listen(Number(process.env.PORT || 4177), '127.0.0.1', () => {
  console.log('Сайт  http://127.0.0.1:' + server.address().port)
  console.log('Кабинет  /cabinet, пользователь admin')
  if (!process.env.ADMIN_PASSWORD) console.log('Временный пароль кабинета  ' + password)
})



