const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { join, dirname, resolve } = require('node:path')
const { mkdtemp, copyFile, rm } = require('node:fs/promises')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')

async function run() {
  const root = resolve(process.argv[2] || __dirname)
  const temp = await mkdtemp(join(require('node:os').tmpdir(),'ok-browser-'))
  const requirePlaywright = process.env.CODEX_MCP_NODE_PATH ? createRequire(join(dirname(process.env.CODEX_MCP_NODE_PATH), 'qa.cjs')) : require
  require('node:fs').mkdirSync('outputs', {recursive:true})
  const { chromium } = requirePlaywright('playwright')
  let server, browser
  try {
    for (const file of ['server.mjs', 'index.html', 'cabinet.html', 'app.js', 'cabinet.js', 'style.css', 'demo.html', 'demo-data.mjs', 'demo-auth.mjs', 'my.html', 'my.js', 'ui.js', 'hero.webp', 'hero-mobile.webp', 'favicon.png', 'consultation.mjs', 'workflow.js', 'diagnosis.mjs']) {
      await copyFile(join(root, file), join(temp, file))
    }
    server = spawn(process.execPath, [join(temp, 'server.mjs'), '--demo'], {
      env: { ...process.env, PORT: '0', ADMIN_PASSWORD: 'browser-test-local' },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const [chunk] = await once(server.stdout, 'data')
    const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
    browser = await chromium.launch({ timeout: 15000 })
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const staff = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      httpCredentials: { username: 'admin', password: 'browser-test-local' },
    })
    const errors = []
    const assets = []
    const mobile = await phone.newPage()
    const desktop = await staff.newPage()
    for (const page of [mobile, desktop]) {
      page.on('pageerror', error => errors.push(error.message))
      page.on('requestfailed', request => assets.push({url: request.url(), error: request.failure()?.errorText}))
    }

    async function checkWidth(page) {
      const layout = await page.evaluate(() => ({ width: window.innerWidth, scroll: document.documentElement.scrollWidth, overflow: Array.from(document.querySelectorAll('body *')).filter(node => node.getBoundingClientRect().right > window.innerWidth).map(node => node.id || node.className || node.tagName).slice(0, 20) }))
      assert.ok(layout.scroll <= layout.width, JSON.stringify(layout))
    }

    const main = await phone.newPage()
    main.setDefaultTimeout(7000)
    await main.goto(url)
    await main.waitForFunction(() => window.scrollY < 10)
    await main.evaluate(() => window.scrollTo({top:document.body.scrollHeight,behavior:'instant'}))
    assert.ok(Math.abs((await main.locator('.site-header').boundingBox()).y) < 2)
    await main.locator('.site-footer').getByRole('link',{name:'Демопрофили'}).waitFor()
    await main.locator('.site-header').getByRole('link',{name:'Демопрофили'}).click()
    await main.locator('[data-account]').first().waitFor()
    assert.equal(await main.locator('[data-account]').count(),5)
    await main.goto(url)
    await main.locator('.service-grid article').first().getByRole('link').click()
    assert.equal(await main.locator('[name=service]').inputValue(), 'Подбор персонала')
    await main.locator('[name=service]').selectOption('')
    await main.locator('textarea').fill('Нужны наставники и адаптация')
    await main.locator('textarea').fill('Не нужен найм, но нужен план на первый месяц')
    assert.match(await main.locator('.recommend button').textContent(), /Адаптация/)
    await main.locator('textarea').fill('кандидаты и наставники')
    assert.equal(await main.locator('.recommend button').count(),2)
    await main.locator('textarea').fill('помогите')
    assert.equal(await main.locator('.recommend button').count(),0)
    await main.locator('textarea').fill('Нужны наставники и адаптация')
    await main.locator('.recommend button').click()
    assert.equal(await main.locator('[name=service]').inputValue(), 'Адаптация сотрудников')
    await main.locator('summary').click()
    assert.equal(await main.locator('[data-demo-task]').count(), 9)
    for (const control of await main.locator('[data-demo-task]').all()) {
      await control.click()
      assert.ok(await main.locator('textarea').inputValue())
    }
    await main.getByRole('checkbox').check()
    await main.locator('[type=submit]').click()
    await main.locator('#another').click()
    assert.equal(await main.locator('[data-demo-task]').first().textContent(), 'Найти сотрудника')
    main.on('pageerror', error => errors.push(error.message))
    await main.goto(url + '/#request')
    await main.getByRole('button', { name: 'Разобрать процессы' }).click()
    assert.equal(await main.getByLabel('Имя', { exact: true }).inputValue(), 'Марина Демо')
    assert.equal(await main.getByLabel('Направление').inputValue(), 'Кадровый аудит')
    assert.equal(await main.getByRole('checkbox').isChecked(), false)
    await checkWidth(main)
    await main.getByRole('button', { name: 'Включить тёмную тему' }).click()
    await main.reload()
    assert.equal(await main.locator('html').getAttribute('data-theme'), 'dark')
    await main.waitForTimeout(500)
    await main.locator('#request-form').screenshot({ path: 'outputs/Форма-с-демозадачами.png' })

    const clients = [
      ['Анна', 'Почта', 'Подбор персонала'],
      ['Илья', 'Телефон', 'Адаптация сотрудников'],
      ['Марина', 'Telegram', 'Кадровый аудит'],
    ]
    const numbers = []
    for (const [name, channel, service] of clients) {
      await main.goto(url + '/demo')
      await main.getByRole('button', { name: new RegExp('Войти как ' + name) }).click()
      await main.waitForURL(/#request$/)
      await main.waitForFunction(expected => document.querySelector('[name=name]').value === expected, name + ' Демо')
      assert.equal(await main.getByLabel('Способ связи').inputValue(), channel)
      assert.equal(await main.getByLabel('Направление').inputValue(), service)
      assert.equal((await main.request.get(url + '/api/inbox')).status(), 403)
      assert.deepEqual(await (await main.request.get(url + '/api/my')).json(), [])
      await main.getByRole('checkbox').check()
      await main.getByRole('button', { name: /Отправить заявку/ }).click()
      const receipt = main.getByText(/Тестовое обращение №/)
      await receipt.waitFor()
      numbers.push((await receipt.textContent()).match(/№(\d+)/)[1])
      await main.getByRole('link', { name: /Проверить статус в/ }).click()
      await main.getByRole('article').waitFor()
      assert.equal(await main.locator('#my-list > article').count(), 1)
      assert.match(await main.getByRole('article').textContent(), new RegExp('№' + numbers.at(-1)))
    }

    const deskProfile = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light', reducedMotion: 'reduce' })
    const desk = await deskProfile.newPage()
    desk.setDefaultTimeout(7000)
    desk.on('pageerror', error => errors.push(error.message))
    await desk.goto(url + '/demo')
    await desk.waitForTimeout(400)
    await desk.screenshot({ path: 'outputs/Пять-демоаккаунтов.png' })
    await desk.getByRole('button', { name: /Войти как Елена/ }).click()
    await desk.waitForURL(/view=new/)
    await desk.locator('#inbox article').first().waitFor()
    await desk.getByText('Елена · менеджер', { exact: true }).waitFor()
    assert.equal(await desk.getByLabel('Статус', { exact: true }).inputValue(), 'new')
    const entry = desk.locator('#request-' + numbers[0])
    await entry.waitFor()
    await desk.getByLabel('Поиск по номеру, имени или услуге').fill('№' + numbers[0])
    assert.equal(await desk.getByRole('article').count(), 1)
    await entry.getByRole('combobox').selectOption('active')
    await entry.getByRole('button', { name: 'Сохранить статус' }).click()
    await desk.getByRole('status').getByText(/В работе/).waitFor()
    await desk.getByRole('link', { name: 'Сменить профиль' }).click()
    await desk.getByRole('button', { name: /Войти как Михаил/ }).click()
    await desk.waitForURL(/view=active/)
    await desk.getByText('Михаил · консультант', { exact: true }).waitFor()
    await entry.getByText('Елена · менеджер', { exact: true }).waitFor()
    const stale = await desk.request.patch(url + '/api/inbox', {data:{id:Number(numbers[0]), revision:0, status:'done'}})
    assert.equal(stale.status(),409)
    await entry.getByRole('button',{name:'Подставить план работы'}).click()
    assert.match(await entry.getByLabel('Ответ клиенту или итог консультации').inputValue(),/испытательный срок/)
    await entry.getByLabel('Ответ клиенту или итог консультации').fill('Готов профиль администратора. Для встречи подготовьте график смен и два примера рабочих задач.')
    await entry.getByRole('combobox').selectOption('done')
    await entry.getByRole('button', { name: 'Сохранить статус и ответ' }).click()
    await desk.getByRole('status').getByText(/Завершена/).waitFor()
    await desk.getByRole('button', { name: /Завершённые/ }).click()
    await entry.getByText('Михаил · консультант', { exact: true }).first().waitFor()
    await desk.locator('#analytics summary').click()
    await desk.locator('meter').first().waitFor()
    await desk.screenshot({path:'outputs/Аналитика.png',fullPage:true})
    const work = entry.locator('.work-panel')
    await work.locator('summary').click()
    await work.getByText('Сообщений пока нет.').waitFor()
    await work.getByLabel('Сообщение клиенту').fill('Пришлите пример рабочей задачи.')
    await work.getByRole('button', {name:'Отправить сообщение'}).click()
    await work.getByText('Пришлите пример рабочей задачи.').waitFor()
    await work.getByLabel(/Внутренняя заметка/).fill('Заметка о передаче между сотрудниками.')
    await work.getByRole('button', {name:'Сохранить внутреннюю заметку'}).click()
    await work.getByText('Заметка о передаче между сотрудниками.').waitFor()
    const scheduled = new Date(Date.now() + 2 * 86400000)
    scheduled.setMinutes(0,0,0)
    const localDate = new Date(scheduled.getTime() - scheduled.getTimezoneOffset()*60000).toISOString().slice(0,16)
    await work.locator('input').fill(localDate)
    await work.getByRole('button', {name:'Предложить время'}).click()
    await work.getByText(/Предложено время/).first().waitFor()
    await desk.getByRole('button', { name: 'Выйти' }).click()
    await desk.waitForURL(/\/demo$/)
    assert.equal((await desk.request.get(url + '/api/inbox')).status(), 401)

    await main.goto(url + '/demo')
    await main.getByRole('button', { name: /Войти как Анна/ }).click()
    await main.getByRole('link', { name: 'Мои заявки', exact: true }).click()
    await main.locator('.status-chip').waitFor()
    await main.getByText(/Готов профиль администратора/).waitFor()
    const privateAttempt = await main.request.post(url + '/api/work/' + numbers[0], {data:{kind:'note',text:'Недоступная запись'}})
    assert.equal(privateAttempt.status(),403)
    assert.equal((await main.request.get(url + '/api/work/' + numbers[1])).status(),404)
    assert.equal((await main.request.get(url + '/api/analytics')).status(),403)
    const clientWork = main.locator('.work-panel')
    await clientWork.locator('summary').click()
    await clientWork.getByText('Пришлите пример рабочей задачи.').waitFor()
    assert.equal(await clientWork.getByText('Заметка о передаче между сотрудниками.').count(),0)
    await clientWork.locator('textarea').fill('Пример подготовлю к встрече.')
    await clientWork.getByRole('button',{name:'Отправить сообщение'}).click()
    await clientWork.getByText('Пример подготовлю к встрече.').waitFor()
    const staleSlot = await main.request.post(url + '/api/work/' + numbers[0], {data:{kind:'confirmed',proposalId:0}})
    assert.equal(staleSlot.status(),409)
    await clientWork.getByRole('button',{name:'Подтвердить время'}).click()
    await clientWork.getByText(/Консультация согласована/).first().waitFor()
    await main.reload()
    await clientWork.locator('summary').click()
    await clientWork.getByText(/Консультация согласована/).first().waitFor()
    await main.waitForTimeout(500)
    await main.screenshot({path:'outputs/История.png',fullPage:true})
    assert.equal(await main.locator('#my-list > article').count(), 1)

    await desktop.goto(url)
    await desktop.locator('.service-grid article').last().getByRole('link').click()
    await desktop.locator('[name=name]').fill('Тест')
    await desktop.locator('[name=contact]').fill('demo@example.com')
    await desktop.locator('textarea').fill('Нужен аудит процессов')
    await desktop.getByRole('checkbox').check()
    await desktop.locator('[type=submit]').click()
    await desktop.locator('#receipt').waitFor()
    await desktop.goto(url)
    await desktop.locator('.hero-art img').evaluate(image => image.decode())
    await desktop.waitForTimeout(500)
    await desktop.screenshot({path:'outputs/Главная — новая шапка.png'})
    await desktop.evaluate(() => window.scrollTo({top:document.body.scrollHeight,behavior:'instant'}))
    assert.ok(Math.abs((await desktop.locator('.site-header').boundingBox()).y) < 2)
    await desktop.screenshot({path:'outputs/Подвал.png'})
    await desktop.evaluate(() => window.scrollTo({top:0,behavior:'instant'}))
    await desktop.getByRole('button', { name: 'Включить тёмную тему' }).click()
    await desktop.screenshot({ path: 'outputs/Отдел-кадров-тёмная-тема.png', fullPage: true })
    for (const width of [320, 390, 768, 1024, 1440, 1920]) {
      await desktop.setViewportSize({ width, height: 900 })
      for (const path of ['/', '/demo', '/my']) {
        await desktop.goto(url + path)
        if (path === '/my') await desktop.getByText('Выберите клиентский профиль', { exact: false }).waitFor()
        await checkWidth(desktop)
      }
    }
    if (process.env.PY_AUDIT) {
      const script = join(process.env.USERPROFILE, '.agents', 'skills', 'site-audit', 'references', 'site-audit', 'check_site.py')
      const audit = execFileSync(process.env.PY_AUDIT, [script, url], { encoding: 'utf8', timeout: 20000 })
      console.log(audit)
    }
    assert.deepEqual(errors, [])
    const unexpected = assets.filter(item => !(item.url.endsWith('/api/my') && item.error === 'net::ERR_ABORTED'))
    assert.deepEqual(unexpected, [])
    console.log('Browser QA passed: five profiles, diagnosis, role boundaries, messages, private notes, confirmed meeting, analytics, two themes, and six widths.')
  } finally {
    await browser?.close()
    if (server && server.exitCode === null) {
      const exited = once(server, 'exit')
      server.kill()
      await exited
    }
    await rm(temp, { recursive: true, force: true })
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })










