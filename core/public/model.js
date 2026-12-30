import { emptyQoc, exportQoc } from './qoc.js'
import { transport } from './transport.js'
export const shapes = ['elbow', 'straight', 'curve']
export const types = [
  'causal',
  'sequence',
  'condition',
  'equivalent',
  'exclusive',
]
export const typeLabels = ['因果', '顺序', '条件', '等价', '互斥']
export const symmetric = (type) => type === 'equivalent' || type === 'exclusive'
export const kinds = ['statement', 'negative', 'open']
export const id = () => crypto.randomUUID()
export function nextName(entries) {
  const used = new Set(entries.map((n) => n.name))
  let name = '未命名笔记'
  for (let i = 2; used.has(name); i++) name = '未命名笔记 ' + i
  return name
}
export const graphMode = (g) => g.mode ?? 'causal'
export const blank = () => ({
  raw: '',
  nodes: [],
  edges: [],
  assets: [],
  order: [],
})

// Longest common subsequence, limited to a single short statement.
export function annotate(text, raw, source) {
  const a = Array.from(text),
    b = Array.from(raw.slice(source.start, source.end))
  if (text === b.join('')) return a.map((text) => ({ text, fromSource: true }))
  if (a.length > 1024 || b.length > 2048)
    return a.map((text) => ({ text, fromSource: false }))
  const d = Array.from(
    { length: a.length + 1 },
    () => new Uint16Array(b.length + 1),
  )
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] =
        a[i - 1] === b[j - 1]
          ? d[i - 1][j - 1] + 1
          : Math.max(d[i - 1][j], d[i][j - 1])
  const tokens = a.map((text) => ({ text, fromSource: false }))
  let i = a.length,
    j = b.length
  while (i && j) {
    if (a[i - 1] === b[j - 1]) {
      const t = tokens[--i]
      t.fromSource = true
      t.offset = --j
    } else if (d[i - 1][j] >= d[i][j - 1]) i--
    else j--
  }
  return tokens
}
export function measure(nodes, raw, start = 0, end = raw.length) {
  let total = 0,
    matched = 0
  const used = new Uint8Array(raw.length),
    discarded = []
  for (const n of nodes.filter((n) => !n.skip)) {
    const chars = Array.from(raw.slice(n.source.start, n.source.end))
    const offsets = [n.source.start]
    for (const c of chars) offsets.push(offsets.at(-1) + c.length)
    n.tokens.forEach((t, i) => {
      total++
      if (t.fromSource) {
        matched++
        const j = t.offset ?? i
        used.fill(1, offsets[j], offsets[j + 1])
      }
    })
  }
  for (let i = start; i < end;) {
    if (used[i]) {
      i++
      continue
    }
    const a = i
    while (i < end && !used[i]) i++
    discarded.push({ start: a, end: i })
  }
  return { rate: total ? Math.floor((100 * matched) / total) : 0, discarded }
}
export function outline(g) {
  const nodes = new Map(g.nodes.map((n) => [n.id, n]))
  const parents = new Map(g.nodes.map((n) => [n.id, new Set()]))
  for (const e of g.edges)
    if (
      types.includes(e.type) &&
      !symmetric(e.type) &&
      nodes.has(e.from) &&
      nodes.has(e.to)
    )
      parents.get(e.to).add(e.from)
  const out = []
  const rank = new Map(g.order.map((k, i) => [k, i]))
  const stack = []
  while (nodes.size) {
    const ready = [...nodes.values()].filter(
      (n) => ![...parents.get(n.id)].some((k) => nodes.has(k)),
    )
    // Keep branches contiguous when several nodes are ready.
    let next
    for (let i = stack.length - 1; i >= 0 && !next; i--)
      next = ready.find((n) => parents.get(n.id).has(stack[i]))
    next ||= ready[0] || nodes.values().next().value
    while (stack.length && !parents.get(next.id).has(stack.at(-1))) stack.pop()
    stack.push(next.id)
    out.push(next)
    nodes.delete(next.id)
  }
  out.sort(
    (a, b) =>
      kinds.indexOf(a.kind) - kinds.indexOf(b.kind) ||
      (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity),
  )
  stack.length = 0
  return out.map((n) => {
    while (
      stack.length &&
      (n.kind !== 'statement' || !parents.get(n.id).has(stack.at(-1)))
    )
      stack.pop()
    const depth = stack.length
    stack.push(n.id)
    return { ...n, depth }
  })
}

export function markdown(g, rows = outline(g)) {
  if (graphMode(g) === 'qoc') return exportQoc(g.qoc ?? emptyQoc())
  const lines = []
  let previous
  for (const [i, n] of rows.entries()) {
    if (n.kind !== previous && n.kind !== 'statement') lines.push('', '---', '')
    previous = n.kind
    const heading = n.depth === 0 && rows[i + 1]?.depth > 0
    const indent = '  '.repeat(Math.max(0, n.depth - 1))
    const prefix = heading ? '## ' : n.kind === 'open' ? '- [ ] ' : '- '
    if (heading) lines.push('')
    lines.push(
      indent +
        prefix +
        n.text.replace(/\r?\n/g, heading ? ' ' : '\n' + indent + '  '),
    )
    if (heading) lines.push('')
    for (const a of g.assets) {
      if (a.node !== n.id) continue
      lines.push('')
      if (a.kind === 'text') {
        for (const line of a.text.split(/\r?\n/))
          lines.push(indent + '  > ' + line)
      } else lines.push(indent + '  ![[assets/' + a.file + ']]')
      lines.push('')
    }
  }
  const text = new Map(rows.map((n) => [n.id, n.text.replace(/\r?\n/g, ' ')]))
  const relations = g.edges.filter(
    (e) => symmetric(e.type) && text.has(e.from) && text.has(e.to),
  )
  if (relations.length) lines.push('', '## 对称关系', '')
  for (const e of relations)
    lines.push(
      '- ' +
        text.get(e.from) +
        (e.type === 'equivalent' ? ' = ' : ' ≠ ') +
        text.get(e.to),
    )
  return lines.length
    ? lines
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim() + '\n'
    : ''
}

export function autosave(target, snapshot, finalize, onStatus) {
  let timer,
    saving = Promise.resolve(),
    unsaved = false
  const writer = id()
  let revision = 0,
    committed = 0,
    flushing = 0
  function save(closing = false) {
    clearTimeout(timer)
    timer = null
    const { name, g } = snapshot()
    if (!name) return saving
    const body = JSON.stringify(g)
    const seq = ++revision
    const keepalive = closing && new Blob([body]).size <= 65536
    const send = async () => {
      if (seq <= committed) return
      try {
        await transport.saveNote(name, JSON.parse(body), {
          writer,
          revision: seq,
          keepalive,
        })
        committed = Math.max(committed, seq)
        if (seq === revision && unsaved) {
          unsaved = false
          onStatus(unsaved)
        }
      } catch {
        if (seq === revision) {
          unsaved = true
          onStatus(unsaved)
        }
      } finally {
        if (seq === flushing) flushing = 0
      }
    }
    if (closing) {
      flushing = seq
      saving = Promise.all([saving, send()])
    } else saving = saving.then(send)
    return saving
  }
  function flushPending(event) {
    finalize()
    const { name, g, uploads } = snapshot()
    if (!name) return
    const pending = timer || revision > committed
    if (pending && (timer || flushing !== revision)) save(true)
    // Larger requests exceed the shared browser keepalive budget.
    if (
      event.type === 'beforeunload' &&
      (uploads ||
        unsaved ||
        (pending && new Blob([JSON.stringify(g)]).size > 65536))
    ) {
      event.preventDefault()
      event.returnValue = true
    }
  }
  target.addEventListener('beforeunload', flushPending)
  target.addEventListener('pagehide', flushPending)

  return {
    save,
    defer() {
      clearTimeout(timer)
      timer = setTimeout(() => save(), transport.editor ? 0 : 300)
    },
    get scheduled() {
      return !!timer
    },
    get pending() {
      return !!timer || revision > committed
    },
    get revision() {
      return revision
    },
    drain() {
      return timer ? save() : saving
    },
  }
}

// Only auto-arrange changes the camera as part of a graph edit.
export function swapSnapshot(from, to, graph, camera) {
  const previous = from.pop()
  to.push({ graph, camera: previous.camera && camera })
  return previous
}
