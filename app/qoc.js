export const emptyQoc = () => ({
  questions: [],
  options: [],
  criteria: [],
  assessments: [],
})
export const cards = (d) => [...d.questions, ...d.options, ...d.criteria]
export const signs = { pass: '+', warn: '~', fail: '-' }
export const weights = { must: '硬约束', should: '重要', nice: '加分' }
export const states = { active: '试用中', chosen: '已选', rejected: '已淘汰' }
export const pair = (o, c) => o + ':' + c
export const byCode = (d) =>
  d.criteria
    .slice()
    .sort((a, b) => Number(a.code.slice(1)) - Number(b.code.slice(1)))
export function nextCode(d) {
  const codes = new Set(d.criteria.map((c) => c.code))
  let i = 1
  while (codes.has('C' + i)) i++
  return 'C' + i
}
export function validateQoc({ mode = 'causal', qoc: d, view }) {
  function check(ok) {
    if (!ok) throw Error('Invalid QOC')
  }
  check(['causal', 'qoc'].includes(mode))
  if (view?.qocView !== undefined)
    check(['graph', 'matrix'].includes(view.qocView))
  for (const p of Object.values(view?.qocNodes ?? {}))
    check(Number.isFinite(p.x) && Number.isFinite(p.y))
  if (d === undefined) return
  for (const key of Object.keys(emptyQoc())) check(Array.isArray(d[key]))
  const ids = new Set(),
    codes = new Set(),
    pairs = new Set()
  const index = (rows) => new Set(rows.map((r) => r.id))
  const qs = index(d.questions),
    os = index(d.options),
    cs = index(d.criteria)
  function unique(set, key) {
    check(!set.has(key))
    set.add(key)
  }
  function row(n) {
    check(typeof n.id === 'string' && /^[\w-]+$/.test(n.id))
    unique(ids, n.id)
  }
  for (const n of cards(d)) {
    row(n)
    check(typeof n.text === 'string')
    if (n.source !== undefined) {
      const { start, end } = n.source
      check(
        Number.isInteger(start) &&
          Number.isInteger(end) &&
          start >= 0 &&
          end >= start,
      )
    }
  }
  for (const q of d.questions) {
    check(q.parentId === undefined || qs.has(q.parentId))
    check(Array.isArray(q.scenarios))
    for (const s of q.scenarios) {
      row(s)
      check(
        typeof s.text === 'string' &&
          ['pending', 'pass', 'fail'].includes(s.status),
      )
    }
  }
  for (const o of d.options)
    check(
      qs.has(o.questionId) &&
        Object.hasOwn(states, o.status) &&
        (o.note === undefined || typeof o.note === 'string'),
    )
  for (const c of d.criteria) {
    check(
      typeof c.code === 'string' &&
        /^C[1-9]\d*$/.test(c.code) &&
        Object.hasOwn(weights, c.weight),
    )
    unique(codes, c.code)
  }
  for (const a of d.assessments) {
    row(a)
    check(
      os.has(a.optionId) &&
        cs.has(a.criterionId) &&
        Object.hasOwn(signs, a.status) &&
        (a.evidence === undefined || typeof a.evidence === 'string'),
    )
    unique(pairs, pair(a.optionId, a.criterionId))
  }
}
export function assess(d, optionId, criterionId, status, evidence = '') {
  const a = d.assessments.find(
    (a) => a.optionId === optionId && a.criterionId === criterionId,
  )
  if (!status) {
    if (a) d.assessments.splice(d.assessments.indexOf(a), 1)
  } else if (a) Object.assign(a, { status, evidence })
  else
    d.assessments.push({
      id: crypto.randomUUID(),
      optionId,
      criterionId,
      status,
      evidence,
    })
}
export function analyze(d) {
  const criteria = byCode(d),
    cells = new Map(
      d.assessments.map((a) => [pair(a.optionId, a.criterionId), a]),
    )
  const gaps = [],
    stats = new Map(),
    coverage = new Map(),
    progress = new Map()
  for (const c of criteria) coverage.set(c.id, { tested: 0, total: 0 })
  for (const q of d.questions)
    progress.set(q.id, {
      total: q.scenarios.length,
      done: q.scenarios.filter((s) => s.status !== 'pending').length,
      passed: q.scenarios.filter((s) => s.status === 'pass').length,
    })
  for (const o of d.options) {
    const s = {
      passCount: 0,
      warnCount: 0,
      failCount: 0,
      mustFailCount: 0,
      untestedIds: [],
      untestedCodes: [],
    }
    stats.set(o.id, s)
    for (const c of criteria) {
      const a = cells.get(pair(o.id, c.id))
      if (a) {
        s[a.status + 'Count']++
        if (c.weight === 'must' && a.status === 'fail') s.mustFailCount++
      }
      if (o.status === 'rejected') continue
      const count = coverage.get(c.id)
      count.total++
      if (a) count.tested++
      else {
        gaps.push({ optionId: o.id, criterionId: c.id })
        s.untestedIds.push(c.id)
        s.untestedCodes.push(c.code)
      }
    }
  }
  return {
    criteria,
    cells,
    gaps,
    stats,
    coverage,
    progress,
    total: gaps.length,
  }
}

// Keep each question's options together. The mean connected column rank
// orders siblings without moving any existing manual coordinates.
export function layoutQoc(d, heights = new Map()) {
  const positions = Object.create(null),
    criteria = byCode(d)
  const rank = new Map(criteria.map((c, i) => [c.id, i]))
  const peers = new Map(d.options.map((o) => [o.id, []]))
  for (const a of d.assessments)
    peers.get(a.optionId).push(rank.get(a.criterionId))
  const center = (o) => {
    const r = peers.get(o.id)
    return r.length ? r.reduce((a, b) => a + b, 0) / r.length : Infinity
  }
  const height = (n) => Math.ceil((heights.get(n.id) ?? 112) / 8) * 8
  function column(items, x, y) {
    for (const n of items) {
      positions[n.id] = { x, y }
      y += height(n) + 24
    }
    return y
  }
  let y = 0
  for (const q of d.questions) {
    const options = d.options
      .filter((o) => o.questionId === q.id)
      .sort((a, b) => center(a) - center(b))
    const bottom = column(options, 320, y)
    positions[q.id] = {
      x: 0,
      y: y + Math.max(0, Math.round((bottom - y - 24 - height(q)) / 16) * 8),
    }
    y = Math.max(bottom, y + height(q) + 24)
  }
  column(criteria, 656, 0)
  return positions
}
export const summary = (s) =>
  s.passCount + '+ / ' + s.failCount + '- / ' + s.untestedIds.length + ' 待测'
export function exportQoc(d) {
  const { criteria, cells, stats, gaps } = analyze(d)
  const lines = []
  if (!d.questions.length && criteria.length)
    lines.push(
      '## 标准',
      '',
      ...criteria.map(
        (c) => '- ' + c.code + ' ' + c.text + '（' + weights[c.weight] + '）',
      ),
      '',
    )
  const clean = (t) => t.replace(/\r?\n/g, '<br>').replaceAll('|', '\\|')
  const table = (items) => '| ' + items.map(clean).join(' | ') + ' |'
  d.questions.forEach((q, i) => {
    lines.push('## Q' + (i + 1) + ' ' + q.text, '')
    for (const s of q.scenarios)
      lines.push(
        '- [' +
          (s.status === 'pass' ? 'x' : ' ') +
          '] ' +
          s.text +
          (s.status === 'fail' ? '（失败）' : ''),
      )
    lines.push(
      '',
      '### Pugh 决策矩阵',
      '',
      table([
        '方案',
        ...criteria.map(
          (c) => c.code + ' ' + c.text + '（' + weights[c.weight] + '）',
        ),
        '汇总',
      ]),
      table(Array(criteria.length + 2).fill('---')),
    )
    for (const o of d.options.filter((o) => o.questionId === q.id)) {
      lines.push(
        table([
          o.text +
            '（' +
            states[o.status] +
            '）' +
            (o.note ? ' ' + o.note : ''),
          ...criteria.map((c) => {
            const a = cells.get(pair(o.id, c.id))
            return a
              ? signs[a.status] + (a.evidence ? ' ' + a.evidence : '')
              : o.status === 'rejected'
                ? '—'
                : '? 待测'
          }),
          summary(stats.get(o.id)),
        ]),
      )
    }
    lines.push('')
  })
  lines.push('## 下一步待测', '')
  const items = new Map(cards(d).map((n) => [n.id, n]))
  for (const { optionId, criterionId } of gaps) {
    const o = items.get(optionId),
      c = items.get(criterionId)
    lines.push('- [ ] ' + o.text + ' · ' + c.code + ' ' + c.text)
  }
  return lines.join('\n').trim() + '\n'
}
