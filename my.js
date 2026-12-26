import { workflowPanel } from './workflow.js'
import { progressPanel } from './ui.js'

const labels = { new: 'Новая', active: 'В работе', done: 'Завершена' }
const list = document.querySelector('#my-list')
const status = document.querySelector('#my-status')

async function render() {
  try {
    const response = await fetch('/api/my', { signal: AbortSignal.timeout(8000) })
    const rows = await response.json()
    if (response.status === 403) {
      status.textContent = 'Выберите клиентский профиль на странице «Демопрофили».'
      return
    }
    if (!response.ok) throw new Error('Inbox unavailable')
    status.textContent = rows.length ? 'Показано заявок — ' + rows.length : 'Пока нет заявок. Отправьте первую через форму сайта.'
    for (const request of rows) {
      const row = document.createElement('article')
      row.id = 'request-' + request.id
      row.className = 'card'
      const title = document.createElement('h2')
      title.textContent = '№' + request.id + ' · ' + (request.service || 'Консультация')
      const state = document.createElement('p')
      state.className = 'status-chip'
      state.textContent = labels[request.status]
      const text = document.createElement('p')
      text.textContent = request.message
      const next = document.createElement('p')
      next.textContent = {
        new: 'Менеджер уточнит детали здесь. Если есть дополнения, напишите в переписке.',
        active: 'Откройте переписку и проверьте, предложено ли время консультации.',
        done: 'Итог консультации можно посмотреть в истории ниже.'
      }[request.status]
      const print = document.createElement('button')
      print.className = 'button outline'
      print.textContent = 'Распечатать или сохранить PDF'
      print.onclick = () => {
        row.classList.add('printing')
        window.print()
        row.classList.remove('printing')
      }
      row.append(title, state, text, next, progressPanel(request), workflowPanel(request.id, false, location.hash === '#request-' + request.id), print)
      list.append(row)
    }
    if (/^#request-\d+$/.test(location.hash)) document.getElementById(location.hash.slice(1))?.scrollIntoView()
  } catch {
    status.textContent = 'Не удалось загрузить заявки. Обновите страницу.'
  }
}

render()

