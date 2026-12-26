export function progressPanel(request) {
  const block = document.createElement('section')
  block.className = 'timeline'
  const title = document.createElement('h3')
  title.textContent = 'Ход работы'
  block.append(title)
  const statuses = { new: 'Новая', active: 'В работе', done: 'Завершена' }
  for (const event of request.history || []) {
    const item = document.createElement('div')
    const label = document.createElement('strong')
    label.textContent = statuses[event.status] + ' · ' + event.author
    const time = document.createElement('small')
    time.textContent = new Date(event.posted.replace(' ', 'T') + 'Z').toLocaleString('ru-RU')
    const body = document.createElement('p')
    body.textContent = event.summary
    item.append(label, time, body)
    block.append(item)
  }
  const created = document.createElement('small')
  created.textContent = 'Заявка получена · ' + new Date(request.created_at.replace(' ', 'T') + 'Z').toLocaleString('ru-RU')
  block.append(created)
  return block
}

const root = document.documentElement
const systemTheme = matchMedia('(prefers-color-scheme: dark)')

function preference() {
  try { return localStorage.getItem('ok-theme') } catch { return null }
}

function applyTheme() {
  const dark = (preference() || (systemTheme.matches ? 'dark' : 'light')) === 'dark'
  root.dataset.theme = dark ? 'dark' : 'light'
  for (const toggle of document.querySelectorAll('[data-theme-toggle]')) {
    toggle.textContent = dark ? 'Светлая' : 'Тёмная'
    toggle.setAttribute('aria-label', dark ? 'Включить светлую тему' : 'Включить тёмную тему')
  }
}
applyTheme()
systemTheme.addEventListener('change', applyTheme)

for (const toggle of document.querySelectorAll('[data-theme-toggle]')) {
  toggle.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem('ok-theme', next) } catch {
      root.dataset.theme = next
      toggle.textContent = next === 'dark' ? 'Светлая' : 'Тёмная'
      toggle.setAttribute('aria-label', next === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему')
      return
    }
    applyTheme()
  })
}

export const sessionReady = fetch('/api/demo/session', { signal: AbortSignal.timeout(6000) })
  .then(response => response.ok ? response.json() : null)
  .catch(() => null)

async function post(url, data) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(8000),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.message || 'Не удалось изменить профиль.')
  return result
}

const profileStatus = document.querySelector('#profile-status')
const accountButtons = [...document.querySelectorAll('[data-account]')]
if (accountButtons.length) {
  for (const button of accountButtons) {
    button.addEventListener('click', async () => {
      for (const item of accountButtons) item.disabled = true
      profileStatus.textContent = 'Открываем профиль…'
      try {
        const profile = await post('/api/demo/session', { id: button.dataset.account })
        location.assign(profile.url)
      } catch {
        profileStatus.textContent = 'Не удалось открыть профиль. Повторите попытку.'
        for (const item of accountButtons) item.disabled = false
      }
    })
  }
}

sessionReady.then(session => {
  const account = session?.account
  if (accountButtons.length) {
    if (session?.enabled) {
      for (const button of accountButtons) button.disabled = false
    } else {
      profileStatus.textContent = 'Для входа запустите сервер командой node server.mjs --demo.'
    }
  }

  for (const bar of document.querySelectorAll('[data-profile]')) {
    if (!account) continue
    const name = document.createElement('span')
    name.textContent = account.name
    const work = document.createElement('a')
    work.href = account.role === 'client' ? '/my' : '/cabinet'
    work.textContent = account.role === 'client' ? 'Мои заявки' : 'Кабинет команды'
    const change = document.createElement('a')
    change.href = '/demo'
    change.textContent = 'Сменить профиль'
    const logout = document.createElement('button')
    logout.type = 'button'
    logout.textContent = 'Выйти'
    const feedback = document.createElement('span')
    feedback.setAttribute('role', 'status')
    logout.addEventListener('click', async () => {
      logout.disabled = true
      try {
        await post('/api/demo/logout', {})
        location.assign('/demo')
      } catch {
        feedback.textContent = 'Не удалось выйти. Попробуйте ещё раз.'
        logout.disabled = false
      }
    })
    bar.append(name, work, change, logout, feedback)
    bar.hidden = false
  }
})
