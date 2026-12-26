import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, copyFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'

test('новая и старая заявки, повторная отправка, вход и смена статуса', { timeout: 15000 }, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'otdel-kadrov-test-'))
  let server
  let address
  const headers = { Authorization: 'Basic ' + Buffer.from('admin:local-test').toString('base64') }

  async function start() {
    server = spawn(process.execPath, [join(temp, 'server.mjs')], {
      env: { ...process.env, PORT: '0', ADMIN_PASSWORD: 'local-test' },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const [chunk] = await once(server.stdout, 'data')
    address = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  }
  async function stop() {
    if (!server || server.exitCode !== null) return
    const exited = once(server, 'exit')
    server.kill()
    await exited
  }

  try {
    for (const file of ['server.mjs', 'index.html', 'cabinet.html', 'demo.html', 'demo-data.mjs', 'demo-auth.mjs', 'consultation.mjs']) {
      await copyFile(new URL(file, import.meta.url), join(temp, file))
    }
    await mkdir(join(temp, 'data'))
    const legacy = new DatabaseSync(join(temp, 'data', 'demo.sqlite'))
    legacy.exec(`CREATE TABLE requests (
      id INTEGER PRIMARY KEY, nonce TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, channel TEXT NOT NULL, contact TEXT NOT NULL,
      service TEXT NOT NULL, message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`)
    legacy.prepare('INSERT INTO requests (nonce, name, channel, contact, service, message) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), 'Старая заявка', 'Почта', 'old@example.com', '', 'Тест миграции')
    legacy.close()
    for (let attempt = 0; attempt < 2; attempt++) {
      const seed = spawn(process.execPath, [join(temp, 'server.mjs'), '--seed-demo'], { stdio: 'ignore' })
      assert.equal((await once(seed, 'exit'))[0], 0)
    }
    await start()
    assert.match(await (await fetch(address + '/demo')).text(), /Демопрофили/)
    const home = await fetch(address)
    assert.equal(home.status, 200)
    assert.match(await home.text(), /Оставить заявку/)
    assert.equal((await fetch(address + '/cabinet')).status, 401)
    assert.equal((await fetch(address + '/api/inbox')).status, 401)
    const application = {
      nonce: randomUUID(), name: 'Тест', channel: 'Почта', contact: 'demo@example.com',
      service: 'Адаптация сотрудников', message: 'Нужен план первого месяца.', demo: true,
    }
    async function send(data) {
      return fetch(address + '/api/requests', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      })
    }
    const invalid = await send({ ...application, contact: 'demo' })
    assert.equal(invalid.status, 422)
    assert.equal((await invalid.json()).field, 'contact')
    const accepted = await send(application)
    assert.equal(accepted.status, 201)
    const saved = await accepted.json()
    assert.deepEqual(await (await send(application)).json(), saved)
    function update(status, extraHeaders) {
      return fetch(address + '/api/inbox', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', ...extraHeaders },
        body: JSON.stringify({ id: saved.id, status }),
      })
    }
    assert.equal((await update('active')).status, 401)
    assert.equal((await update('unknown', headers)).status, 422)
    assert.equal((await update('active', { ...headers, Origin: 'https://other.example' })).status, 403)
    const updated = await update('active', { ...headers, Origin: address })
    assert.equal(updated.status, 200)
    assert.deepEqual(await updated.json(), { id: saved.id, status: 'active' })
    await stop()
    await start()
    const inbox = await fetch(address + '/api/inbox', { headers })
    assert.equal(inbox.status, 200)
    const rows = await inbox.json()
    assert.equal(rows.length, 7)
    assert.equal(rows.at(-1).name, 'Старая заявка')
    assert.equal(rows.at(-1).status, 'new')
    assert.deepEqual(rows.slice(1, -1).map(row => row.status).sort(), ['active', 'active', 'done', 'new', 'new'])
    assert.equal(rows[0].status, 'active')
    assert.equal(rows[0].id, saved.id)
    assert.equal(rows[0].service, application.service)
    assert.equal((await fetch(address + '/cabinet', { headers })).status, 200)
  } finally {
    await stop()
    await rm(temp, { recursive: true, force: true })
  }
})

