import { workflowPanel, renderAnalytics } from './workflow.js'
import { progressPanel } from './ui.js'

const drafts = new Map()
const plans = {
  'Подбор персонала': 'Согласуем задачи на испытательный срок. Для каждой задачи определим проверяемый критерий и вопрос на интервью. Подготовьте описание вакансии и примеры типовых задач.',
  'Адаптация сотрудников': 'Назначим наставника и разберём первый день. На первой неделе дадим пробную задачу, на четвёртой — сверим результат с руководителем. Подготовьте список доступов и обязанностей.',
  'Кадровый аудит': 'Разберём один недавний случай задержки. Зафиксируем участников, сроки и момент передачи задачи. Назначим владельца каждого этапа и проверим изменения на следующем цикле.'
}

const inbox = document.querySelector('#inbox')
const status = document.querySelector('#status')
const button = document.querySelector('#refresh')
const search = document.querySelector('#search')
const filter = document.querySelector('#status-filter')
const queueButtons = [...document.querySelectorAll('[data-queue]')]
const labels = { new: 'Новая', active: 'В работе', done: 'Завершена' }
const demoNotes = {
  new: 'Вы в очереди менеджера. Найдите заявку по номеру, уточните детали в переписке и переведите её в работу.',
  active: 'Вы в очереди консультанта. Предложите время встречи, затем напишите итог и завершите заявку.',
}
const view = new URLSearchParams(location.search).get('view')
if (Object.hasOwn(demoNotes, view)) {
  filter.value = view
  const note = document.querySelector('#staff-demo-note')
  note.textContent = demoNotes[view]
  note.hidden = false
}

let requests = []
let busy = false

function draw() {
  for (const control of queueButtons) {
    const queue = control.dataset.queue
    control.setAttribute('aria-pressed', String(queue === filter.value))
    control.querySelector('strong').textContent = requests.filter(row => !queue || row.status === queue).length
  }
  const query = search.value.trim().toLocaleLowerCase('ru').replace(/^№\s*/, '')
  const matches = requests.filter(request => {
    const matchesStatus = !filter.value || request.status === filter.value
    if (/^\d+$/.test(query)) return matchesStatus && String(request.id) === query
    const searchable = [request.name, request.service, request.message, request.contact, request.updated_by || '']
    const matchesQuery = searchable.some(value => value.toLocaleLowerCase('ru').includes(query))
    return matchesStatus && matchesQuery
  })
  inbox.replaceChildren(...matches.map(card))
  status.textContent = matches.length
    ? 'Показано ' + matches.length + ' из ' + requests.length + ' последних заявок.'
    : requests.length ? 'По выбранным условиям ничего не найдено.' : 'Пока нет заявок. Отправьте тестовую заявку через форму сайта.'
}

function setBusy(value) {
  busy = value
  button.disabled = value
  search.disabled = value
  filter.disabled = value
  for (const control of queueButtons) control.disabled = value
  for (const select of inbox.querySelectorAll('select')) {
    select.disabled = value
    const save = select.closest('.status-controls').querySelector('button')
    save.disabled = value || (select.value === select.dataset.savedStatus && !drafts.has(select.id))
    select.closest('article').querySelector('textarea').disabled = value
  }
}

function card(request) {
  const entry = document.createElement('article')
  entry.className = 'card'
  entry.id = 'request-' + request.id
  const heading = document.createElement('h2')
  heading.tabIndex = -1
  heading.textContent = '№' + request.id + ' · ' + request.name
  const details = document.createElement('dl')
  for (const [label, value] of [
    ['Получена', request.created_at + ' UTC'],
    ['Связь', request.channel + ' · ' + request.contact],
    ['Направление', request.service || 'Нужна помощь с выбором'],
    ['Задача', request.message],
    ...(request.updated_by ? [['Статус изменил', request.updated_by]] : []),
  ]) {
    const name = document.createElement('dt')
    name.textContent = label
    const text = document.createElement('dd')
    text.textContent = value
    details.append(name, text)
  }

  const controls = document.createElement('div')
  controls.className = 'status-controls'
  const label = document.createElement('label')
  label.textContent = 'Статус заявки №' + request.id
  const select = document.createElement('select')
  for (const [value, text] of Object.entries(labels)) select.add(new Option(text, value))
  select.id = 'state-' + request.id
  select.value = request.status
  select.dataset.savedStatus = request.status
  label.append(select)
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'button outline'
  save.textContent = 'Сохранить статус'
  const responseLabel = document.createElement('label')
  responseLabel.textContent = 'Ответ клиенту или итог консультации'
  const summary = document.createElement('textarea')
  summary.maxLength = 2000
  summary.rows = 4
  summary.value = drafts.get(select.id) || ''
  responseLabel.append(summary)
  const suggest = document.createElement('button')
  suggest.type = 'button'
  suggest.className = 'button outline'
  suggest.textContent = 'Подставить план работы'
  function sync() {
    if (summary.value.trim()) drafts.set(select.id, summary.value)
    else drafts.delete(select.id)
    save.disabled = select.value === request.status && !summary.value.trim()
    save.textContent = summary.value.trim() ? 'Сохранить статус и ответ' : 'Сохранить статус'
    suggest.disabled = !!summary.value
  }
  suggest.onclick = () => {
    if (busy) return
    summary.value = plans[request.service] || 'Уточним цель консультации, участников и ожидаемый результат на первой встрече.'
    sync()
    summary.focus()
  }
  summary.oninput = sync
  select.onchange = sync
  sync()
  save.addEventListener('click', () => changeStatus(request, select.value, summary.value))
  controls.append(label, save)
  entry.append(heading, details, progressPanel(request), workflowPanel(request.id, true), responseLabel, suggest, controls)
  return entry
}

async function changeStatus(request, nextStatus, summary) {
  if (busy) return
  setBusy(true)
  try {
    const response = await fetch('/api/inbox', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: request.id, status: nextStatus, summary, revision: request.revision }),
      signal: AbortSignal.timeout(10000),
    })
    if (response.status === 409) {
      status.textContent = 'Другой сотрудник обновил заявку. Обновите список и проверьте ответ. Черновик сохранён.'
      return
    }
    if (!response.ok) throw new Error('Status update failed')
    const result = await response.json()
    drafts.delete('state-' + request.id)
    request.history = result.history
    request.revision = result.revision
    request.status = result.status
    request.updated_by = result.updatedBy
    void renderAnalytics(document.querySelector('#analytics'))
    draw()
    status.textContent = 'Статус заявки №' + request.id + ' — «' + labels[request.status] + '».'
  } catch {
    status.textContent = 'Не удалось сохранить статус заявки №' + request.id + '. Повторите попытку.'
  } finally {
    setBusy(false)
    const target = document.querySelector('#request-' + request.id + ' select') || filter
    target.focus()
  }
}

async function refresh() {
  if (busy) return
  setBusy(true)
  status.textContent = 'Загружаем заявки…'
  try {
    const response = await fetch('/api/inbox', { signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw new Error('Inbox unavailable')
    requests = await response.json()
    void renderAnalytics(document.querySelector('#analytics'))
    draw()
  } catch {
    status.textContent = 'Не удалось обновить список. Повторите попытку.'
  } finally {
    setBusy(false)
  }
}

for (const control of queueButtons) {
  control.addEventListener('click', () => {
    filter.value = control.dataset.queue
    draw()
  })
}

button.addEventListener('click', refresh)
search.addEventListener('input', draw)
filter.addEventListener('change', draw)
refresh()

