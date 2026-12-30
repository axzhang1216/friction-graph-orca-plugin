import ELK from './elk.js'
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
  viewport,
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
    const b = footprint(n, assets)
    const positioned = Number.isFinite(n.x) && Number.isFinite(n.y)
    if (fixed.has(n.id) || (fresh ? !fresh.has(n.id) : positioned)) {
      if (!positioned) throw Error('locked node needs coordinates')
      boxes.set(n.id, b)
    } else pending.set(n.id, { ...b, anchor: n.anchorId ?? anchorId })
  }
  // On an empty canvas keep the topology intact whenever the entire batch fits.
  if (
    viewport &&
    !boxes.size &&
    !assets.length &&
    edges.length &&
    nodes.length > 1
  ) {
    const layout = incrementalLayout({ nodes, edges, newIds })
    const right = Math.max(...layout.map((n) => n.x + pending.get(n.id).w))
    const bottom = Math.max(...layout.map((n) => n.y + pending.get(n.id).h))
    const { width, height, x, y, z, bar } = viewport
    const available = bar?.top ?? height
    if ((right - 48) * z + 48 <= width && (bottom - 48) * z + 48 <= available) {
      const dx = snap((width / 2 - x) / z - (right + 48) / 2)
      const dy = snap((available / 2 - y) / z - (bottom + 48) / 2)
      return layout.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }))
    }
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
    if (viewport) {
      const spot = visibleSpot(
        b,
        obstacles,
        viewport,
        upstream[0] ?? downstream,
        placed.length + pending.size > 0,
      )
      if (spot) {
        boxes.set(k, { ...b, ...spot })
        placed.push(k)
        continue
      }
    }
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
  if (!viewport && placed.length > 1 && active.length) {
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

function footprint(n, assets) {
  const rack = assets.filter((a) => a.node === n.id)
  const rackWidth =
    rack
      .slice(0, 4)
      .reduce((sum, a) => sum + (a.kind === 'text' ? 128 : 32) + 4, 0) +
    (rack.length > 4 ? 40 : 0)
  return {
    x: n.x,
    y: n.y,
    w: Math.max(n.width ?? 280, rackWidth),
    h:
      (n.height ?? 48 + Math.floor(Array.from(n.text ?? '').length / 16) * 24) +
      (rack.length ? 40 : 0),
  }
}
const ceil = (n) => Math.ceil(n / 8) * 8
const floor = (n) => Math.floor(n / 8) * 8

// A nearest free grid point lies on an obstacle boundary, a margin, or the target axis.
function visibleSpot(
  b,
  obstacles,
  { x, y, z, width, height, bar },
  anchor,
  batch,
) {
  const left = ceil((16 - x) / z),
    top = ceil((16 - y) / z)
  const right = floor((width - 16 - x) / z - b.w),
    bottom = floor((height - 16 - y) / z - b.h)
  if (right < left || bottom < top) return
  const visible =
    anchor &&
    anchor.x + anchor.w >= left &&
    anchor.x <= right + b.w &&
    anchor.y + anchor.h >= top &&
    anchor.y <= bottom + b.h
  const tx = visible
    ? anchor.x + anchor.w + 80
    : batch
      ? left
      : (left + right) / 2
  const ty = visible
    ? anchor.y + (anchor.h - b.h) / 2
    : batch
      ? top
      : (top + bottom) / 2
  const xs = new Set([left, right, snap(tx)]),
    ys = new Set([top, bottom, snap(ty)])
  const blocks = obstacles.map((a) => [
    a.x - b.w - 24,
    a.y - b.h - 24,
    a.x + a.w + 24,
    a.y + a.h + 24,
  ])
  if (bar)
    blocks.push([
      (bar.left - x - 8) / z - b.w,
      (bar.top - y - 8) / z - b.h,
      (bar.right - x + 8) / z,
      (bar.bottom - y + 8) / z,
    ])
  for (const [l, t, r, d] of blocks) {
    xs.add(floor(l))
    xs.add(ceil(r))
    ys.add(floor(t))
    ys.add(ceil(d))
  }
  let best,
    score = Infinity
  for (const u of xs) {
    if (u < left || u > right) continue
    const column = blocks.filter(([l, , r]) => u > l && u < r)
    for (const v of ys) {
      if (v < top || v > bottom) continue
      const cost = (u - tx) ** 2 + (v - ty) ** 2
      if (cost < score && !column.some(([, t, , d]) => v > t && v < d)) {
        best = { x: u, y: v }
        score = cost
      }
    }
  }
  return best
}

let elk
const options = {
  'elk.algorithm': 'layered',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.layering.strategy': 'NETWORK_SIMPLEX',
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
  'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
  'elk.layered.nodePlacement.bk.edgeStraightening': 'IMPROVE_STRAIGHTNESS',
  'elk.layered.cycleBreaking.strategy': 'GREEDY_MODEL_ORDER',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
  'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
  'elk.layered.unnecessaryBendpoints': 'true',
  'elk.layered.mergeEdges': 'false',
  'elk.separateConnectedComponents': 'true',
  'elk.aspectRatio': '1.6',
  'elk.layered.spacing.nodeNodeBetweenLayers': '88',
  'elk.spacing.nodeNode': '40',
  'elk.spacing.edgeNode': '28',
  'elk.layered.spacing.edgeNodeBetweenLayers': '32',
  'elk.spacing.edgeEdge': '16',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '16',
  'elk.spacing.componentComponent': '72',
}
export async function autoArrange(nodes, edges, assets = [], direction = 'LR') {
  const down = direction === 'TB'
  const ordered = [...nodes].sort((a, b) =>
    down ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x,
  )
  const boxes = new Map(ordered.map((n) => [n.id, footprint(n, assets)]))
  const groups = new Map(
    ordered.map((n) => [n.id, { members: [], ports: [], width: 0, height: 0 }]),
  )
  const connected = new Set()
  for (const e of edges) {
    connected.add(e.from)
    connected.add(e.to)
    if (!['equivalent', 'exclusive'].includes(e.type)) continue
    const a = groups.get(e.from),
      b = groups.get(e.to)
    if (a !== b)
      for (const [id, group] of groups) if (group === b) groups.set(id, a)
  }
  const children = [],
    singles = []
  for (const [id, group] of groups) {
    const b = boxes.get(id)
    if (!connected.has(id)) {
      singles.push(b)
      continue
    }
    if (!group.members.length) {
      group.id = 'n' + children.length
      children.push(group)
    }
    b.x = down && group.width ? group.width + 24 : 0
    b.y = !down && group.height ? group.height + 24 : 0
    group.width = Math.max(group.width, b.x + ceil(b.w))
    group.height = Math.max(group.height, b.y + ceil(b.h))
    group.members.push(id)
  }
  // Fixed ports keep external links attached to the correct member of a pair.
  const slots = new Map()
  function port(id, out, index) {
    const group = groups.get(id)
    if (group.members.length === 1) return group.id
    const b = boxes.get(id)
    const side = down ? (out ? 'SOUTH' : 'NORTH') : out ? 'EAST' : 'WEST'
    const key = side + id
    if (!slots.has(key)) slots.set(key, { peers: [], size: down ? b.w : b.h })
    const { peers } = slots.get(key)
    const p = {
      id: 'p' + index + side,
      width: 0,
      height: 0,
      x: down ? b.x + b.w / 2 : out ? group.width : 0,
      y: down ? (out ? group.height : 0) : b.y + b.h / 2,
      layoutOptions: { 'elk.port.side': side },
    }
    group.layoutOptions = { 'elk.portConstraints': 'FIXED_POS' }
    peers.push(p)
    group.ports.push(p)
    return p.id
  }
  const links = []
  edges.forEach(({ from, to }, i) => {
    if (groups.get(from) === groups.get(to)) return
    links.push({
      id: 'e' + i,
      sources: [port(from, true, i)],
      targets: [port(to, false, i)],
    })
  })
  const order = new Map(ordered.map((n, i) => [n.id, i]))
  const rank = (link, key) => order.get(edges[Number(link.id.slice(1))][key])
  links.sort(
    (a, b) =>
      rank(a, 'from') - rank(b, 'from') || rank(a, 'to') - rank(b, 'to'),
  )
  for (const { peers, size } of slots.values()) {
    if (peers.length < 2) continue
    const axis = down ? 'x' : 'y'
    peers.forEach((p, i) => {
      p[axis] +=
        Math.min(14, (size - 20) / (peers.length - 1)) *
        (i - (peers.length - 1) / 2)
    })
  }
  elk ??= new ELK()
  const run = (ratio) =>
    elk.layout({
      id: 'root',
      layoutOptions: {
        ...options,
        'elk.aspectRatio': ratio,
        'elk.direction': down ? 'DOWN' : 'RIGHT',
      },
      children: children.map(({ members, ...node }) => node),
      edges: links,
    })
  let graph = await run(options['elk.aspectRatio'])
  // ELK can stack wide independent components in one tall column.
  if (graph.height * 1.4 > graph.width && children.length > 1) {
    const wide = await run('3.2')
    if (wide.height < graph.height) graph = wide
  }
  for (const node of graph.children) {
    for (const id of children[Number(node.id.slice(1))].members) {
      const b = boxes.get(id)
      b.x += 48 + snap(node.x)
      b.y += 48 + snap(node.y)
    }
  }
  const routes = new Map()
  for (const edge of graph.edges) {
    const e = edges[Number(edge.id.slice(1))]
    const section = edge.sections[0]
    const points = [
      section.startPoint,
      ...(section.bendPoints ?? []),
      section.endPoint,
    ].map((p) => [48 + Math.round(p.x), 48 + Math.round(p.y)])
    routes.set(e.id, { from: e.from, to: e.to, points })
  }
  const stride = ceil(Math.max(0, ...singles.map((b) => b.w)) + 32)
  const columns = Math.max(
    1,
    Math.ceil(Math.sqrt(singles.length * 1.6)),
    Math.floor(graph.width / stride),
  )
  let top = children.length ? 48 + ceil(graph.height) + 56 : 48,
    bottom = top
  singles.forEach((b, i) => {
    if (i % columns === 0) top = bottom
    b.x = 48 + (i % columns) * stride
    b.y = top
    bottom = Math.max(bottom, top + ceil(b.h + 32))
  })
  return {
    nodes: nodes.map((n) => {
      const { x, y } = boxes.get(n.id)
      return { ...n, x, y }
    }),
    routes,
    width: Math.max(
      graph.width,
      Math.min(columns, singles.length) * stride - 32,
    ),
    height: singles.length ? bottom - 80 : graph.height,
  }
}

export function translate(nodes, initial, dx, dy, released) {
  const shift = (v) => (released ? snap(v) : v)
  for (const n of nodes) {
    const start = initial.get(n.id)
    if (start) {
      n.x = start.x + shift(dx)
      n.y = start.y + shift(dy)
    }
  }
}
