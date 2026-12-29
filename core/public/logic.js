export const states = ['refuted', 'doubt', 'weak', 'valid']
export const ownState = (n) =>
  Number.isInteger(n.state) ? states[n.state] : (n.state ?? 'valid')
export const supports = (e) => e.type === 'causal' || e.type === 'condition'

// Start at each node's ceiling. Each decrease schedules only direct dependents.
// A node can decrease at most three times, even inside a support cycle.
export function propagate({ nodes, edges }) {
  const peers = new Map(),
    incoming = new Map(),
    children = new Map(),
    levels = new Map()
  for (const n of nodes) {
    peers.set(n.id, [])
    incoming.set(n.id, [])
    children.set(n.id, [])
    levels.set(n.id, states.indexOf(ownState(n)))
  }
  const byId = new Map(nodes.map((n) => [n.id, n]))
  for (const e of edges)
    if (supports(e) && byId.has(e.from) && byId.has(e.to)) {
      incoming.get(e.to).push(e.from)
      children.get(e.from).push(e.to)
    } else if (e.type === 'equivalent' && byId.has(e.from) && byId.has(e.to)) {
      for (const [a, b] of [
        [e.from, e.to],
        [e.to, e.from],
      ]) {
        peers.get(a).push(b)
        children.get(a).push(b)
      }
    }
  const pending = new Set(byId.keys())
  for (const k of pending) {
    pending.delete(k)
    const parents = incoming.get(k)

    const any = byId.get(k).gate === 'or'
    let support = parents.reduce(
      (acc, p) =>
        any ? Math.max(acc, levels.get(p)) : Math.min(acc, levels.get(p)),
      any && parents.length ? 0 : 3,
    )
    // Equalities constrain the gate result, never its input count.
    for (const peer of peers.get(k))
      support = Math.min(support, levels.get(peer))
    if (support >= levels.get(k)) continue
    levels.set(k, support)
    for (const child of children.get(k)) pending.add(child)
  }
  return new Map([...levels].map(([k, v]) => [k, states[v]]))
}

export function conflicts(graph, effective = propagate(graph)) {
  const flags = new Map()
  for (const { id, from, to, type } of graph.edges) {
    if (
      type === 'exclusive' &&
      effective.get(from) === 'valid' &&
      effective.get(to) === 'valid'
    ) {
      for (const key of [id, from, to]) flags.set(key, { conflict: true })
    }
  }
  return flags
}

export const templates = [
  [
    '观点反驳链',
    '原观点声称没有例外',
    '反例可以复现',
    '原观点存在例外',
    '至少有一个反例',
    '不存在任何反例',
  ],
  [
    '项目决策树',
    '小范围试点通过',
    '同类项目已验证',
    '方案具备可行性',
    '方案可以实施',
    '方案无法实施',
  ],
  [
    '现象归因链',
    '出现异常波动',
    '排除采集误差',
    '波动来自真实变化',
    '数据确实发生了变化',
    '真实数据没有变化',
  ],
]
export function scaffold(index) {
  const [title, ...labels] = templates[index]
  let raw = '# ' + title + '\n'
  const nodes = labels.map((text, i) => {
    const start = raw.length
    raw += text + '。\n'
    const [x, y] = [
      [48, 80],
      [48, 288],
      [328, 184],
      [592, 184],
      [592, 360],
    ][i]
    return {
      id: 'n' + i,
      text,
      kind: 'statement',
      source: { start, end: start + text.length },
      x,
      y,
      ...(i === 2 && index === 1 ? { gate: 'or' } : {}),
    }
  })
  const edges = ['condition', 'causal', 'equivalent', 'exclusive'].map(
    (type, i) => ({
      id: 'e' + i,
      from: 'n' + i,
      to: i < 2 ? 'n2' : 'n' + (i + 1),
      type,
    }),
  )
  return { raw, nodes, edges, assets: [], order: [] }
}
