// World coordinates, independent of DOM and zoom. Supply measured width/height
// where available. Only unpositioned nodes move unless newIds is explicit.
const snap = (v) => Math.round(v / 8) * 8
const overlap = (a, b) =>
  a.x < b.x + b.w + 24 &&
  b.x < a.x + a.w + 24 &&
  a.y < b.y + b.h + 24 &&
  b.y < a.y + a.h + 24
const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
function crossings(edges, boxes, activeCount) {
  const center = (k) => {
    const b = boxes.get(k)
    return b && { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  }
  const lines = edges
    .map((e) => [center(e.from), center(e.to)])
    .filter(([a, b]) => a && b)
  let count = 0
  for (let i = 0; i < activeCount && i < lines.length; i++) {
    const [a, b] = lines[i]
    for (let j = i + 1; j < lines.length; j++) {
      const [c, d] = lines[j]
      if (
        side(a, b, c) * side(a, b, d) < 0 &&
        side(c, d, a) * side(c, d, b) < 0
      )
        count++
    }
  }
  return count
}

export function incrementalLayout({
  nodes,
  edges = [],
  assets = [],
  lockedIds = [],
  newIds,
  anchorId,
  origin,
}) {
  const fixed = new Set(lockedIds)
  const fresh = newIds && new Set(newIds)
  const boxes = new Map(),
    pending = new Map(),
    placed = []
  const loose = assets
    .filter((a) => !a.node)
    .map((a) => ({ ...a, w: a.width ?? 64, h: a.height ?? 64 }))
  for (const n of nodes) {
    const rack = assets.filter((a) => a.node === n.id)
    const rackWidth =
      rack
        .slice(0, 4)
        .reduce((sum, a) => sum + (a.kind === 'text' ? 128 : 32) + 4, 0) +
      (rack.length > 4 ? 40 : 0)
    const b = {
      x: n.x,
      y: n.y,
      w: Math.max(n.width ?? 280, rackWidth),
      h:
        (n.height ??
          48 + Math.floor(Array.from(n.text ?? '').length / 16) * 24) +
        (rack.length ? 40 : 0),
    }
    const positioned = Number.isFinite(n.x) && Number.isFinite(n.y)
    if (fixed.has(n.id) || (fresh ? !fresh.has(n.id) : positioned)) {
      if (!positioned) throw Error('locked node needs coordinates')
      boxes.set(n.id, b)
    } else pending.set(n.id, { ...b, anchor: n.anchorId ?? anchorId })
  }
  const occupied = () => [...boxes.values(), ...loose]
  const anchors = (k) =>
    edges
      .filter((e) => e.to === k && boxes.has(e.from))
      .map((e) => boxes.get(e.from))
  const original = occupied()
  const firstX = original.length
    ? Math.max(...original.map((a) => a.x + a.w)) + 96
    : 48
  const sources = nodes.filter((n) => boxes.has(n.id) && n.source)
  while (pending.size) {
    const k =
      [...pending.keys()].find(
        (k) => !edges.some((e) => e.to === k && pending.has(e.from)),
      ) ?? pending.keys().next().value
    const b = pending.get(k)
    pending.delete(k)
    const upstream = anchors(k)
    const source = nodes.find((n) => n.id === k).source
    const distance = (n) =>
      Math.max(source.start - n.source.end, n.source.start - source.end, 0)
    const nearest =
      source &&
      sources.reduce(
        (best, n) => (!best || distance(n) < distance(best) ? n : best),
        null,
      )
    const anchor = boxes.get(b.anchor) ?? boxes.get(nearest?.id)
    if (!upstream.length && anchor) upstream.push(anchor)
    const downstream = boxes.get(
      edges.find((e) => e.from === k && boxes.has(e.to))?.to,
    )
    const obstacles = occupied()
    b.x = snap(
      origin?.x ??
        (upstream.length
          ? Math.max(...upstream.map((a) => a.x + a.w)) + 88
          : downstream
            ? downstream.x - b.w - 88
            : firstX),
    )
    const y = snap(
      origin?.y ??
        (upstream.length
          ? upstream.reduce((sum, a) => sum + a.y + a.h / 2, 0) /
              upstream.length -
            b.h / 2
          : (downstream?.y ?? 48)),
    )
    // Only obstacle boundaries can be nearer than the first free grid row.
    const rows = []
    for (const a of obstacles) {
      rows.push(Math.ceil((a.y + a.h + 24) / 8) * 8)
      const above = Math.floor((a.y - b.h - 24) / 8) * 8
      if (y < 0 || above >= 0) rows.push(above)
    }
    rows.sort((a, b) => Math.abs(a - y) - Math.abs(b - y) || b - a)
    if (upstream.length) rows.unshift(snap(upstream[0].y + upstream[0].h + 64))
    rows.unshift(y)
    b.y = rows.find(
      (row) => !obstacles.some((a) => overlap(a, { ...b, y: row })),
    )
    if (!Number.isFinite(b.y)) throw Error('invalid layout bounds')
    boxes.set(k, b)
    placed.push(k)
  }
  // Adjacent swaps are accepted only if both footprints fit and crossings fall.
  const moving = new Set(placed)
  const active = edges.filter((e) => moving.has(e.from) || moving.has(e.to))
  if (placed.length > 1 && active.length) {
    const stable = edges.filter((e) => !moving.has(e.from) && !moving.has(e.to))
    const score = () => crossings([...active, ...stable], boxes, active.length)
    let best = score()
    placed.sort(
      (a, b) =>
        boxes.get(a).x - boxes.get(b).x || boxes.get(a).y - boxes.get(b).y,
    )
    for (let pass = 0; pass < placed.length && best; pass++) {
      let changed = false
      for (let i = 1; i < placed.length; i++) {
        const a = boxes.get(placed[i - 1]),
          b = boxes.get(placed[i])
        if (a.x !== b.x) continue
        const ay = a.y,
          by = b.y
        a.y = by
        b.y = ay
        const fits = [a, b].every(
          (o) => !occupied().some((other) => other !== o && overlap(o, other)),
        )
        const next = fits ? score() : Infinity
        if (next < best) {
          best = next
          changed = true
          ;[placed[i - 1], placed[i]] = [placed[i], placed[i - 1]]
        } else {
          a.y = ay
          b.y = by
        }
      }
      if (!changed) break
    }
  }
  return nodes.map((n) => {
    const { x, y } = boxes.get(n.id)
    return { ...n, x, y }
  })
}
