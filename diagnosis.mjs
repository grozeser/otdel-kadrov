const rules = {
  hire: [
    ['поиск сотрудника', 4, /(?:поиск|найти|нанять)\s+(?:нов[а-я]*\s+)?(?:сотрудник|специалист|менеджер)/u],
    ['найм и интервью', 2, /(?:ваканс|нанят|найм|кандидат|собеседован|подбор|интервью)/u],
  ],
  onboard: [
    ['первые недели', 4, /(?:перв\S*\s+(?:день|недел|месяц)|испытательн\S*\s+срок)/u],
    ['адаптация и наставники', 2, /(?:адаптац|наставник|нович|стажиров)/u],
  ],
  audit: [
    ['ответственность и согласования', 4, /(?:распредел\S*\s+обязанност|передач\S*\s+задач|узк\S*\s+мест)/u],
    ['аудит и процессы', 2, /(?:дублир|аудит|задерж|согласован|ответственност|процесс|обязанност)/u],
  ],
}

export function diagnose(value) {
  const segments = value.toLowerCase().replaceAll('ё', 'е')
    .split(/[.!?;\n,]|\s+(?:но|зато|а)\s+/u)
    .map(segment => segment.trim())
    .filter(segment => segment && !/^(?:нам\s+)?(?:не\s+(?:нуж|треб|ищ|хот)|без\s+)/u.test(segment))
  const scored = Object.entries(rules).map(([key, group]) => {
    const matched = group.filter(([, , pattern]) => segments.some(segment => pattern.test(segment)))
    return { key, reasons: matched.map(([reason]) => reason), score: matched.reduce((sum, [, weight]) => sum + weight, 0) }
  }).sort((a, b) => b.score - a.score)
  if (!scored[0].score) return []
  return scored.filter(item => item.score && scored[0].score - item.score <= 1)
}
