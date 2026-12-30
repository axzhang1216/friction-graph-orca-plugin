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
