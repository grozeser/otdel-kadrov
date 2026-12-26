function element(tag, text, className) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  return node
}

async function requestWork(id, payload) {
  const options = { signal: AbortSignal.timeout(8000) }
  if (payload) {
    options.method = 'POST'
    options.headers = { 'Content-Type': 'application/json' }
    options.body = JSON.stringify(payload)
  }
  const response = await fetch('/api/work/' + id, options)
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || data.message || 'Обновите карточку и повторите.')
  return data
}

const meetingLabels = { proposal: 'Предложено время', confirmed: 'Консультация согласована', declined: 'Клиент запросил другое время' }
const formatSlot = slot => new Date(slot).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })

export function workflowPanel(id, staff, open = false) {
  const panel = element('details', '', 'work-panel')
  const heading = element('summary', staff ? 'Написать клиенту или назначить встречу' : 'Переписка и время консультации')
  const body = element('div', '', 'work-body')
  const thread = element('div', '', 'thread')
  const meeting = element('div', '', 'meeting')
  const feedback = element('p')
  feedback.setAttribute('role', 'status')
  const reload = element('button', 'Обновить переписку', 'button outline')
  reload.type = 'button'
  const form = element('form', '', 'thread-form')
  const label = element('label', staff ? 'Сообщение клиенту' : 'Сообщение консультанту')
  const field = element('textarea')
  field.rows = 3
  field.maxLength = 2000
  field.required = true
  label.append(field)
  const send = element('button', 'Отправить сообщение', 'button primary')
  send.type = 'submit'
  form.append(label, send)
  body.append(reload, feedback, thread, form, meeting)
  if (staff) {
    const privateForm = element('form', '', 'thread-form private-form')
    const privateLabel = element('label', 'Внутренняя заметка · видит только команда')
    const privateText = element('textarea')
    privateText.required = true
    privateText.rows = 2
    privateText.maxLength = 2000
    privateLabel.append(privateText)
    const note = element('button', 'Сохранить внутреннюю заметку', 'button outline')
    privateForm.append(privateLabel, note)
    privateForm.onsubmit = event => {
      event.preventDefault()
      submit({ kind:'note', text:privateText.value }, privateText)
    }
    body.append(privateForm)
  }
  panel.append(heading, body)
  let busy = false
  let version = 0
  let timer
  let previous

  function setBusy(value) {
    busy = value
    for (const control of body.querySelectorAll('button,textarea,input')) control.disabled = value
  }

  function draw(data) {
    const signature = JSON.stringify(data)
    if (signature === previous) return
    previous = signature
    const draftSlot = meeting.querySelector('input')?.value || ''
    thread.replaceChildren()
    const messages = data.events.filter(row => row.kind === 'message' || row.kind === 'note')
    if (!messages.length) thread.append(element('p', 'Сообщений пока нет.'))
    for (const row of messages) {
      const item = element('article', '', row.kind === 'note' ? 'thread-note' : 'thread-message')
      item.append(element('strong', row.author + (row.kind === 'note' ? ' · Только для команды' : '')))
      item.append(element('small', new Date(row.created_at.replace(' ', 'T') + 'Z').toLocaleString('ru-RU')))
      item.append(element('p', row.text))
      thread.append(item)
    }
    meeting.replaceChildren(element('h3', 'Время консультации'))
    const current = data.meeting
    if (current) meeting.append(element('p', meetingLabels[current.kind] + ' · ' + formatSlot(current.slot) + ' · местное время'))
    for (const row of data.events.filter(event => event.slot).slice(-5).reverse()) {
      meeting.append(element('small', row.author + ' · ' + meetingLabels[row.kind] + ' · ' + formatSlot(row.slot)))
    }

    if (staff) {
      const schedule = element('form', '', 'thread-form')
      const when = element('label', 'Дата и время в вашем часовом поясе')
      const slot = element('input')
      slot.type = 'datetime-local'
      slot.step = 1800
      slot.value = draftSlot
      slot.required = true
      when.append(slot)
      schedule.append(when, element('button', 'Предложить время', 'button primary'))
      schedule.onsubmit = event => {
        event.preventDefault()
        submit({ kind:'proposal', slot: new Date(slot.value).toISOString(), proposalId: current?.id ?? null })
      }
      meeting.append(schedule)
    } else if (current?.kind === 'proposal') {
      for (const [kind, title] of [['confirmed','Подтвердить время'], ['declined','Попросить другое время']]) {
        const button = element('button', title, 'button outline')
        button.onclick = () => submit({kind, proposalId:current.id})
        meeting.append(button)
      }
    } else if (!current) {
      meeting.append(element('p', 'Консультант предложит дату. Пожелания можно написать в сообщении.'))
    }
  }

  async function submit(payload, clearField) {
    if (busy) return
    version++
    setBusy(true)
    feedback.textContent = 'Загрузка…'
    try {
      draw(await requestWork(id, payload))
      if (payload && staff) void renderAnalytics(document.querySelector('#analytics'))
      if (clearField) clearField.value = ''
      feedback.textContent = payload ? 'Сохранено.' : 'Обновлено.'
    } catch (error) {
      feedback.textContent = error.message || 'Не удалось сохранить изменения.'
    } finally {
      setBusy(false)
    }
  }
  function watch() {
    clearTimeout(timer)
    if (!panel.open || !panel.isConnected) return
    timer = setTimeout(async () => {
      if (!panel.open || !panel.isConnected) return
      const seen = version
      if (!busy && !document.hidden && !body.contains(document.activeElement)) {
        try {
          const data = await requestWork(id)
          if (seen === version && panel.open && panel.isConnected) draw(data)
        } catch {
          // A manual refresh displays the server error.
        }
      }
      watch()
    }, 12000)
  }
  panel.addEventListener('toggle', () => {
    if (panel.open) submit()
    watch()
  })
  reload.onclick = () => submit()
  form.onsubmit = event => {
    event.preventDefault()
    submit({ kind:'message', text: field.value }, field)
  }
  if (open) panel.open = true
  return panel
}

export async function renderAnalytics(container) {
  if (!container) return
  const body = container.querySelector('.analytics-grid')
  try {
    const response = await fetch('/api/analytics', {signal:AbortSignal.timeout(8000)})
    if (!response.ok) throw new Error('analytics')
    const data = await response.json()
    const count = key => data.status.find(row => row.label === key)?.n || 0
    const headline = element('p', 'Всего заявок — ' + data.total + ' · Завершено — ' + count('done') +
      ' · Записей подтверждено — ' + (data.meetings.find(row => row.label === 'confirmed')?.n || 0))
    const labels = {new:'Новые', active:'В работе', done:'Завершены', proposal:'Предложено время', confirmed:'Подтверждены', declined:'Нужны другие даты'}
    body.replaceChildren()
    for (const [title, rows] of [['По статусам',data.status], ['По услугам',data.services], ['По каналам связи',data.channels], ['Новые за 7 дней',data.days], ['Запись на консультацию',data.meetings]]) {
      const block = element('section', '', 'analytics-card')
      block.append(element('h3', title))
      if (!rows.length) block.append(element('p', 'Пока нет данных.'))
      const max = Math.max(1, ...rows.map(row => row.n))
      for (const row of rows) {
        const label = element('label', (labels[row.label] || row.label) + ' · ' + row.n)
        const bar = element('meter')
        bar.max = max
        bar.value = row.n
        label.append(bar)
        block.append(label)
      }
      body.append(block)
    }
    container.querySelector('.analytics-total').replaceChildren(headline)
  } catch {
    container.querySelector('.analytics-total').textContent = 'Аналитика недоступна. Обновите список.'
  }
}
