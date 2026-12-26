import { diagnose } from '/diagnosis.mjs'
import { clientDemos } from '/demo-data.mjs'
import { sessionReady } from '/ui.js'

const form = document.querySelector('#request-form')
const fields = form.elements
const error = document.querySelector('#error')
const button = form.querySelector('button[type="submit"]')
const confirmation = document.querySelector('#confirmation')
const finderOptions = document.querySelector('#finder-options')
const finderResult = document.querySelector('#finder-result')
const finderApply = document.querySelector('#finder-apply')
const demoKey = new URLSearchParams(location.search).get('demo')
const demoMode = Object.hasOwn(clientDemos, demoKey)
let selectedScenario
const scenarios = {
  hire: ['Подбор персонала', 'Профиль вакансии', ['Задачи на первые три месяца', 'Критерии для отбора кандидатов', 'Вопросы для собеседования']],
  onboard: ['Адаптация сотрудников', 'План первого месяца', ['День 1 · знакомство с наставником и рабочими инструментами', 'Неделя 1 · первая задача и обратная связь', 'Месяц 1 · встреча по результатам и план на следующий месяц']],
  audit: ['Кадровый аудит', 'Карта проблем и решений', ['Где задачи застревают', 'Кто отвечает за каждый этап', 'Что изменить в первую очередь']],
}

function showScenario(key) {
  selectedScenario = key
  const [service, title, bullets] = scenarios[key]
  const heading = document.createElement('h3')
  heading.textContent = title
  const direction = document.createElement('p')
  direction.textContent = service
  const list = document.createElement('ul')
  for (const bullet of bullets) {
    const item = document.createElement('li')
    item.textContent = bullet
    list.append(item)
  }
  finderResult.replaceChildren(heading, direction, list)
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    finderResult.animate([{ opacity: 0.3, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'ease-out' })
  }
  finderApply.dataset.service = service
  finderApply.hidden = false
  for (const option of finderOptions.querySelectorAll('button')) {
    option.setAttribute('aria-pressed', String(option.dataset.scenario === key))
  }
}

finderOptions.hidden = false
for (const option of finderOptions.querySelectorAll('button')) {
  option.addEventListener('click', () => showScenario(option.dataset.scenario))
}
showScenario(demoMode ? demoKey : 'onboard')
document.querySelector('#finder-demo-note').hidden = !demoMode
const contacts = new Map()
const contactOptions = {
  'Телефон': ['Номер телефона', 'tel', '+7 000 000-00-00'],
  'Почта': ['Электронная почта', 'email', 'demo@example.com'],
  'Telegram': ['Имя пользователя в Telegram', 'text', '@demo_test'],
}

let nonce = crypto.randomUUID()
let busy = false
let signedInClient = null
const examples = {
  interview: ['hire', 'Проверить кандидатов', 'Кандидаты хорошо проходят интервью, но не справляются с реальными задачами. Нужна система оценки на собеседовании.'],
  growth: ['hire', 'Открыть филиал', 'Открываем филиал. Требуется определить порядок найма и составить профили трёх вакансий.'],
  mentor: ['onboard', 'Разгрузить наставника', 'Наставники повторяют одни и те же объяснения. Нужны инструкции и контрольные точки первой недели.'],
  retention: ['onboard', 'Снизить ранние уходы', 'Новички уходят до окончания испытательного срока. Хотим разобрать причины и пересмотреть адаптацию.'],
  roles: ['audit', 'Разделить обязанности', 'Два отдела дублируют обязанности. Требуется распределить ответственность за согласования.'],
  delay: ['audit', 'Ускорить согласования', 'Согласования занимают неделю. Нужно выявить задержки и определить владельцев этапов.']
}
const more = document.createElement('details')
more.innerHTML = '<summary>Ещё 6 задач</summary><div class="task-options"></div>'
for (const [key, [, title]] of Object.entries(examples)) {
  const item = document.createElement('button')
  item.type = 'button'
  item.dataset.demoTask = key
  item.textContent = title
  item.setAttribute('aria-pressed', 'false')
  more.lastElementChild.append(item)
}
document.querySelector('#preset-status').before(more)

const recommendations = document.createElement('div')
recommendations.className = 'recommend'
recommendations.setAttribute('aria-live', 'polite')
document.querySelector('#message-hint').after(recommendations)
function recommend() {
  recommendations.replaceChildren()
  if (fields.service.value || !fields.message.value.trim()) return
  const matches = diagnose(fields.message.value)
  if (!matches.length) {
    recommendations.textContent = 'Отправьте задачу без направления, если нужна помощь с выбором.'
    return
  }
  if (matches.length > 1) recommendations.append('Подходят несколько направлений. Укажите, что важнее сейчас.')
  for (const { key, reasons } of matches) {
    const choice = document.createElement('button')
    choice.type = 'button'
    choice.className = 'button outline'
    choice.textContent = scenarios[key][0] + ' · ' + reasons.join(', ')
    choice.onclick = () => {
      fields.service.value = scenarios[key][0]
      recommendations.replaceChildren()
      fields.service.focus()
    }
    recommendations.append(choice)
  }
}
fields.message.addEventListener('input', recommend)
fields.service.addEventListener('change', recommend)
const taskOptions = [...document.querySelectorAll('[data-demo-task]')]
for (const option of taskOptions) option.addEventListener('click', () => applyPreset(option.dataset.demoTask))
document.querySelector('#task-picker').hidden = false
sessionReady.then(session => {
  if (session?.account?.role === 'client') signedInClient = session.account.id
  if (demoMode && location.hash === '#request' && !fields.name.value && !fields.message.value) applyPreset(demoKey)
})

function updateContact() {
  const [label, type, placeholder] = contactOptions[fields.channel.value]
  document.querySelector('#contact-label').textContent = label
  fields.contact.type = type
  fields.contact.placeholder = placeholder
}

function clearError() {
  error.textContent = ''
  form.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid')
}

fields.channel.addEventListener('change', () => {
  updateContact()
  fields.contact.value = contacts.get(fields.channel.value) || ''
  clearError()
})

fields.contact.addEventListener('input', () => contacts.set(fields.channel.value, fields.contact.value))

for (const link of document.querySelectorAll('[data-service]')) {
  link.addEventListener('click', event => {
    if (busy || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (form.hidden) resetForm()
    fields.service.value = link.dataset.service
    recommend()
    if (link === finderApply && demoMode) applyPreset(selectedScenario)
    if (location.hash !== '#request') history.pushState(null, '', '#request')
    document.querySelector('#request').scrollIntoView()
    fields.name.focus({ preventScroll: true })
  })
}

form.addEventListener('input', clearError)

function applyPreset(key) {
  if (busy) return
  const source = examples[key]?.[0] || key
  const identity = clientDemos[signedInClient || source]
  fields.name.value = identity.name
  fields.channel.value = identity.channel
  updateContact()
  fields.contact.value = identity.contact
  contacts.set(identity.channel, identity.contact)
  fields.service.value = scenarios[source][0]
  fields.message.value = examples[key]?.[2] || clientDemos[source].message
  recommend()
  for (const option of taskOptions) option.setAttribute('aria-pressed', String(option.dataset.demoTask === key))
  document.querySelector('#preset-status').textContent = 'Пример заполнен. Проверьте поля и отправьте заявку.'
  fields.demo.checked = false
  clearError()
}

function resetForm() {
  form.reset()
  recommend()
  contacts.clear()
  for (const option of taskOptions) option.setAttribute('aria-pressed', 'false')
  document.querySelector('#preset-status').textContent = ''
  updateContact()
  clearError()
  nonce = crypto.randomUUID()
  confirmation.hidden = true
  form.hidden = false
  fields.name.focus()
}

document.querySelector('#another').addEventListener('click', resetForm)

form.addEventListener('submit', async event => {
  event.preventDefault()
  if (busy) return
  clearError()
  const values = Object.fromEntries(new FormData(form))
  const payload = { ...values, nonce, demo: fields.demo.checked }
  busy = true
  button.disabled = true
  button.textContent = 'Отправляем…'
  try {
    const response = await fetch('/api/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    })
    const result = await response.json()
    if (!response.ok) {
      error.textContent = result.message
      const invalid = fields.namedItem(result.field || '')
      invalid?.setAttribute('aria-invalid', 'true')
      invalid?.focus()
      return
    }
    document.querySelector('#receipt').textContent = 'Тестовое обращение №' + result.id + ' сохранено в кабинете команды.'
    form.hidden = true
    const accountLink = document.querySelector('#receipt-account')
    accountLink.hidden = !signedInClient
    accountLink.querySelector('a').href = '/my#request-' + result.id
    confirmation.hidden = false
    confirmation.focus()
  } catch {
    error.textContent = 'Не удалось получить подтверждение. Проверьте соединение и повторите отправку.'
  } finally {
    button.textContent = 'Отправить заявку ↗'
    button.disabled = false
    busy = false
  }
})


