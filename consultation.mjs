export function consultation(db, onlyDemo) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS discussion (
      id INTEGER PRIMARY KEY,
      request_id INTEGER NOT NULL REFERENCES requests(id),
      author TEXT NOT NULL,
      role TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('message','note','proposal','confirmed','declined')),
      text TEXT NOT NULL DEFAULT '',
      slot TEXT,
      consultant TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS discussion_request ON discussion(request_id, id);
  `)
  const allowed = db.prepare('SELECT demo_owner FROM requests WHERE id = ?')
  const allowedDemo = db.prepare('SELECT 1 FROM requests WHERE id = ? AND ' + onlyDemo)
  const publicEvents = db.prepare("SELECT * FROM discussion WHERE request_id = ? AND kind <> 'note' ORDER BY id DESC LIMIT 100")
  const staffEvents = db.prepare('SELECT * FROM discussion WHERE request_id = ? ORDER BY id DESC LIMIT 100')
  const meeting = db.prepare("SELECT id, kind, slot, consultant FROM discussion WHERE request_id = ? AND kind IN ('proposal','confirmed','declined') ORDER BY id DESC LIMIT 1")
  const duplicateSlot = db.prepare(`SELECT 1 FROM discussion d
    WHERE d.kind='confirmed' AND d.slot=? AND d.request_id<>?
    AND d.consultant=?
    AND d.id=(SELECT MAX(id) FROM discussion WHERE request_id=d.request_id AND kind IN ('proposal','confirmed','declined'))
    LIMIT 1`)
  const insert = db.prepare('INSERT INTO discussion (request_id, author, role, kind, text, slot, consultant) VALUES (?, ?, ?, ?, ?, ?, ?)')

  function access(id, account, admin) {
    const row = allowed.get(id)
    if (!row) return null
    if (admin) return 'staff'
    if (account?.role === 'staff' && allowedDemo.get(id)) return 'staff'
    if (account?.role === 'client' && row.demo_owner === account.id) return 'client'
    return null
  }

  function detail(id, role) {
    return { events: (role === 'staff' ? staffEvents : publicEvents).all(id).reverse(), meeting: meeting.get(id) || null }
  }

  function write(id, role, author, input) {
    const text = typeof input.text === 'string' ? input.text.trim() : ''
    const kind = input.kind
    if (text.length > 2000) return { error: 'Сократите текст до 2000 символов.', status: 422 }
    if (kind === 'message' || (kind === 'note' && role === 'staff')) {
      if (!text) return { error: 'Введите текст.', status: 422 }
      insert.run(id, author, role, kind, text, null, null)
      return detail(id, role)
    }
    const current = meeting.get(id)
    if (kind === 'proposal' && role === 'staff') {
      const ms = typeof input.slot === 'string' ? Date.parse(input.slot) : NaN
      if (!Number.isFinite(ms) || ms < Date.now() || ms > Date.now() + 90 * 86400000 || ms % 1800000 !== 0) {
        return { error: 'Выберите время в будущем с шагом в 30 минут. Горизонт записи — 90 дней.', status: 422 }
      }
      if ((current?.id || null) !== input.proposalId) {
        return { error: 'Время уже изменилось. Обновите карточку.', status: 409 }
      }
      insert.run(id, author, role, kind, text, new Date(ms).toISOString(), author)
      return detail(id, role)
    }
    if ((kind === 'confirmed' || kind === 'declined') && role === 'client') {
      if (current?.kind !== 'proposal' || input.proposalId !== current.id) {
        return { error: 'Предложение уже изменилось. Обновите карточку.', status: 409 }
      }
      if (kind === 'confirmed' && (Date.parse(current.slot) <= Date.now() || duplicateSlot.get(current.slot, id, current.consultant))) {
        return { error: 'Время уже недоступно. Запросите другой вариант.', status: 409 }
      }
      insert.run(id, author, role, kind, text, current.slot, current.consultant)
      return detail(id, role)
    }
    return { error: 'Действие недоступно для этого профиля.', status: 403 }
  }

  function analytics(admin) {
    const scope = admin ? '1=1' : onlyDemo
    const base = ' FROM requests WHERE ' + scope
    return {
      total: db.prepare('SELECT COUNT(*) AS n' + base).get().n,
      status: db.prepare('SELECT status AS label, COUNT(*) AS n' + base + ' GROUP BY status ORDER BY n DESC').all(),
      services: db.prepare("SELECT COALESCE(NULLIF(service,''),'Без направления') AS label, COUNT(*) AS n" + base + ' GROUP BY 1 ORDER BY n DESC').all(),
      channels: db.prepare('SELECT channel AS label, COUNT(*) AS n' + base + ' GROUP BY channel ORDER BY n DESC').all(),
      days: db.prepare("SELECT date(created_at) AS label, COUNT(*) AS n" + base + " AND created_at>=date('now','-6 day') GROUP BY 1 ORDER BY 1").all(),
      meetings: db.prepare("SELECT d.kind AS label, COUNT(*) AS n FROM requests r JOIN discussion d ON d.id=(SELECT MAX(id) FROM discussion WHERE request_id=r.id AND kind IN ('proposal','confirmed','declined')) WHERE " + scope + ' GROUP BY d.kind').all(),
    }
  }

  return { access, detail, write, analytics }
}
