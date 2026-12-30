import { types, typeLabels } from './model.js'
const colors = ['ink', 'seq', 'cond', 'equal', 'neg', 'ink-2'],
  width = [2, 1.5, 1.5, 1.5, 2, 1.5],
  dash = ['', '', '7 5', '', '', '3 5']
const round = 'stroke-linecap="round" stroke-linejoin="round"'
export function defs(prefix = '') {
  const marker = (name, x, y, shape) =>
    '<marker id="' +
    prefix +
    name +
    '" markerUnits="userSpaceOnUse" orient="auto" refX="' +
    x +
    '" refY="' +
    y +
    '" markerWidth="12" markerHeight="10" ' +
    round +
    '>' +
    shape +
    '</marker>'
  return (
    '<defs>' +
    marker(
      'm0',
      3.2,
      5,
      '<path d="M1 1.2 L10.5 5 L1 8.8 L3.2 5 Z" fill="var(--ink)"/>',
    ) +
    [1, 2]
      .map((i) =>
        marker(
          'm' + i,
          8.25,
          5,
          '<path d="M2 1.5 L9 5 L2 8.5" fill="none" stroke="var(--' +
            colors[i] +
            ')" stroke-width="1.5"/>',
        ),
      )
      .join('') +
    marker(
      'd',
      10,
      4,
      '<path d="M1 4 L5.5 0.8 L10 4 L5.5 7.2 Z" fill="var(--canvas)" stroke="var(--cond)" stroke-width="1.4"/>',
    ) +
    '</defs>'
  )
}
function path(d, i, p = '') {
  if (i >= 3)
    return (
      '<path ' +
      round +
      ' d="' +
      d +
      '" fill="none" stroke="var(--' +
      colors[i] +
      ')" stroke-width="' +
      width[i] +
      '" stroke-dasharray="' +
      (dash[i] || 'none') +
      '"/>'
    )
  return `<path ${round} d="${d}" fill="none" stroke="var(--${colors[i]})" stroke-width="${width[i]}" stroke-dasharray="${dash[i] || 'none'}" marker-end="url(#${p}m${i})" ${i === 2 ? 'marker-start="url(#' + p + 'd)"' : ''}/>`
}
const icons = [
  'M3 6H27 M21 2L29 6 21 10Z',
  'M3 6H29 M22 2L29 6 22 10',
  'M2 6L6 2 10 6 6 10Z M11 6H14 M17 6H20 M23 6H29 M23 2L29 6 23 10',
  'M3 4H29 M3 8H29',
  'M3 6H9 M23 6H29 M11 10L15 2 M17 10L21 2',
]
export const sample = (i) =>
  '<svg width="32" height="12" viewBox="0 0 32 12" aria-hidden="true"><path ' +
  round +
  ' stroke="currentColor" stroke-width="1.35" fill="' +
  (i === 0 ? 'currentColor' : 'none') +
  '" d="' +
  icons[i] +
  '"/></svg>'

// Sample normals along the routed path so both rails follow bends and detours.
function decorate(line, i) {
  const len = line.getTotalLength(),
    at = (t) => line.getPointAtLength(t)
  const angle = (t) => {
    const a = at(Math.max(0, t - 1)),
      b = at(Math.min(len, t + 1))
    return Math.atan2(b.y - a.y, b.x - a.x)
  }
  if (i === 3) {
    const rails = ['', ''],
      steps = Math.max(2, Math.min(1024, Math.ceil(len / 4)))
    for (let k = 0; k <= steps; k++) {
      const t = (len * k) / steps,
        p = at(t),
        theta = angle(t)
      for (const side of [0, 1]) {
        const offset = side ? 2.5 : -2.5
        rails[side] +=
          (k ? 'L' : 'M') +
          (p.x - offset * Math.sin(theta)) +
          ',' +
          (p.y + offset * Math.cos(theta))
      }
    }
    const other = line.cloneNode()
    line.after(other)
    for (const [k, rail] of [line, other].entries()) {
      rail.setAttribute('class', 'rail')
      rail.setAttribute('d', rails[k])
    }
  } else if (i === 4) {
    const mid = len / 2,
      p = at(mid),
      scale = Math.min(1, len / 28)
    line.setAttribute(
      'stroke-dasharray',
      [mid - 10 * scale, 20 * scale, len, 0].join(' '),
    )
    line.insertAdjacentHTML(
      'afterend',
      '<path class="breaks" transform="translate(' +
        p.x +
        ' ' +
        p.y +
        ') rotate(' +
        (angle(mid) * 180) / Math.PI +
        ') scale(' +
        scale +
        ')" d="M-6 7L0 -7 M0 7L6 -7" stroke="var(--neg)" stroke-width="2" stroke-linecap="round"/>',
    )
  }
}
export function intersects(a, b, r) {
  let t = 0,
    u = 1
  for (let i = 0; i < 2; i++) {
    const diff = b[i] - a[i]
    if (!diff) {
      if (a[i] < r[i] || a[i] > r[i + 2]) return false
      continue
    }
    const l = (r[i] - a[i]) / diff,
      h = (r[i + 2] - a[i]) / diff
    t = Math.max(t, Math.min(l, h))
    u = Math.min(u, Math.max(l, h))
  }
  return t <= u
}
// Visibility graph over padded corners for obstructed curves.
function detour(a, b, rects) {
  const points = [
    a,
    b,
    ...rects.flatMap(([x, y, w, h]) => [
      [x - 12, y - 12],
      [w + 12, y - 12],
      [x - 12, h + 12],
      [w + 12, h + 12],
    ]),
  ]
  const dist = points.map(() => Infinity),
    prev = [],
    seen = new Set()
  dist[0] = 0
  while (true) {
    let k = -1
    dist.forEach((d, i) => {
      if (!seen.has(i) && d < (dist[k] ?? Infinity)) k = i
    })
    if (k < 0) return [a, b]
    if (k === 1) break
    seen.add(k)
    const p = points[k]
    points.forEach((q, i) => {
      const d = dist[k] + Math.hypot(p[0] - q[0], p[1] - q[1])
      if (d < dist[i] && !rects.some((r) => intersects(p, q, r))) {
        dist[i] = d
        prev[i] = k
      }
    })
  }
  const route = [b]
  for (let k = prev[1]; k; k = prev[k]) route.unshift(points[k])
  return [a, ...route]
}
// Side indices match the bounds array: left, top, right, bottom.
export function endpoints(boxes, edges, tiny = false) {
  const groups = new Map(),
    links = new Map()
  const center = (r, axis) => (r[axis] + r[axis + 2]) / 2
  function register(box, side, peer) {
    if (!groups.has(box)) groups.set(box, [[], [], [], []])
    const point = []
    groups.get(box)[side].push({ peer, point })
    return point
  }
  for (const e of edges) {
    const a = boxes.get(e.from),
      b = boxes.get(e.to)
    if (!a || !b) continue
    const dx = center(b, 0) - center(a, 0),
      dy = center(b, 1) - center(a, 1)
    const horizontal =
      Math.abs(dx) > (a[2] - a[0] + b[2] - b[0]) / 2 + 16 || Math.abs(dy) < 40
    const side = horizontal ? (dx > 0 ? 2 : 0) : dy > 0 ? 3 : 1
    links.set(e, {
      horizontal,
      s: register(a, side, b),
      t: register(b, side ^ 2, a),
    })
  }
  // Expand only crowded sides, preserving room for the markers at each corner.
  for (const [box, sides] of groups) {
    sides.forEach((items, side) => {
      if (tiny || items.length < 2) return
      const axis = 1 - (side % 2)
      box[axis + 2] = Math.max(
        box[axis + 2],
        box[axis] + 24 + 14 * (items.length - 1),
      )
    })
  }
  for (const [box, sides] of groups) {
    sides.forEach((items, side) => {
      const axis = 1 - (side % 2)
      items.sort((a, b) => center(a.peer, axis) - center(b.peer, axis))
      const gap =
        items.length < 2
          ? 0
          : Math.max(0, box[axis + 2] - box[axis] - (tiny ? 0 : 24)) /
            (items.length - 1)
      items.forEach(({ point }, i) => {
        point[1 - axis] = box[side]
        point[axis] = center(box, axis) + gap * (i - (items.length - 1) / 2)
      })
    })
  }
  return links
}

// Search channels along obstacle boundaries only when the central dogleg is blocked.
function orthogonal(s, t, axis, rects) {
  const clear = (a, b) => !rects.some((r) => intersects(a, b, r))
  const mid = (s[axis] + t[axis]) / 2
  const p = [...s],
    q = [...t]
  p[axis] = q[axis] = mid
  if (clear(s, p) && clear(p, q) && clear(q, t)) return [s, p, q, t]
  const axes = [0, 1].map((k) =>
    [
      ...new Set([
        s[k],
        t[k],
        ...rects.flatMap((r) => [r[k] - 6, r[k + 2] + 6]),
      ]),
    ].sort((a, b) => a - b),
  )
  const queue = [{ point: s, cost: 0 }],
    best = new Set()
  while (queue.length) {
    queue.sort((a, b) => b.score - a.score)
    const current = queue.pop(),
      a = current.point
    if (best.has(String(a))) continue
    best.add(String(a))
    if (a[0] === t[0] && a[1] === t[1]) {
      const result = []
      for (let c = current; c; c = c.prev) result.unshift(c.point)
      return result
    }
    for (const k of [axis, 1 - axis]) {
      const i = axes[k].indexOf(a[k])
      for (const step of [-1, 1]) {
        const b = [...a]
        b[k] = axes[k][i + step]
        if (b[k] === undefined || best.has(String(b)) || !clear(a, b)) continue
        const cost =
          current.cost +
          Math.abs(a[k] - b[k]) +
          (current.prev && current.axis !== k ? 24 : 0)
        queue.push({
          point: b,
          prev: current,
          axis: k,
          cost,
          score: cost + Math.abs(b[0] - t[0]) + Math.abs(b[1] - t[1]),
        })
      }
    }
  }
  return [s, p, q, t]
}
export function rounded(points, radius) {
  const pts = []
  for (const p of points) {
    const a = pts.at(-2),
      b = pts.at(-1)
    if (b && p[0] === b[0] && p[1] === b[1]) continue
    if (a && [0, 1].some((k) => a[k] === b[k] && b[k] === p[k])) pts.pop()
    pts.push(p)
  }
  let d = 'M' + pts[0]
  for (let i = 1; i < pts.length - 1; i++) {
    const c = pts[i],
      distance = (p) => Math.hypot(p[0] - c[0], p[1] - c[1])
    const r = Math.min(
      radius,
      distance(pts[i - 1]) / 2,
      distance(pts[i + 1]) / 2,
    )
    const near = (p) => c.map((n, k) => n + ((p[k] - n) * r) / distance(p))
    d += ' L' + near(pts[i - 1]) + ' Q' + c + ' ' + near(pts[i + 1])
  }
  return d + ' L ' + pts.at(-1)
}

export function marquee(boxes, edges, rect, hits) {
  const nodes = new Set(
    [...boxes]
      .filter(
        ([, r]) =>
          r[0] <= rect[2] &&
          r[2] >= rect[0] &&
          r[1] <= rect[3] &&
          r[3] >= rect[1],
      )
      .map(([id]) => id),
  )
  const links = new Set(
    edges
      .filter((e) => (nodes.has(e.from) && nodes.has(e.to)) || hits(e.id, rect))
      .map((e) => e.id),
  )
  return { nodes, links }
}

export function pathHits(path, rect) {
  const box = path.getBBox?.()
  if (
    box &&
    (box.x > rect[2] ||
      box.y > rect[3] ||
      box.x + box.width < rect[0] ||
      box.y + box.height < rect[1])
  )
    return false
  const len = path.getTotalLength()
  const at = (t) => {
    const p = path.getPointAtLength(t)
    return [p.x, p.y]
  }
  let a = at(0)
  for (let t = 4; t < len + 4; t += 4) {
    const b = at(Math.min(t, len))
    if (intersects(a, b, rect)) return true
    a = b
  }
  return false
}
// Path anchors include the marker overhang and round stroke caps.
export function route(a, b, rects, shift, link, i, shape = 'elbow', points) {
  const startGap = i === 2 ? 11.7 : 3 + width[i] / 2
  const endGap = [11.3, 5.5, 5.5, 4.75, 5, 4.75][i]
  if (shape === 'elbow' && points) {
    // Compact text or editing can shrink a card away from its original port.
    const inset = (box, p, q, d) => {
      const axis = Math.abs(q[0] - p[0]) > Math.abs(q[1] - p[1]) ? 0 : 1
      const cross = 1 - axis
      if (p[cross] < box[cross] + 3 || p[cross] > box[cross + 2] - 3) return
      const sign = Math.sign(q[axis] - p[axis])
      const end = [...p]
      end[axis] = box[axis + (sign > 0 ? 2 : 0)] + d * sign
      return end
    }
    const start = inset(a, points[0], points[1], startGap)
    const end = inset(b, points.at(-1), points.at(-2), endGap)
    if (start && end) return rounded([start, ...points.slice(1, -1), end], 9)
  }
  const axis = link.horizontal ? 0 : 1
  const sign = link.s[axis] === a[axis] ? -1 : 1
  const advance = (point, d) =>
    point.map((v, k) => (k === axis ? v + d * sign : v))
  const s = advance(link.s, startGap)
  const t = advance(link.t, -endGap)
  if (shape === 'straight') return 'M' + s + ' L ' + t
  if (shape === 'elbow') {
    const gap = (t[axis] - s[axis]) * sign
    const padded = rects.map(([x, y, u, v]) => [x - 5, y - 5, u + 5, v + 5])
    function handle(point, direction) {
      let length = Math.max(0, Math.min(28, gap / 2))
      for (const r of padded) {
        if (point[1 - axis] < r[1 - axis] || point[1 - axis] > r[3 - axis])
          continue
        const distance =
          (r[axis + (direction * sign > 0 ? 0 : 2)] - point[axis]) *
          direction *
          sign
        if (distance > 0) length = Math.min(length, Math.max(0, distance - 1))
      }
      return advance(point, length * direction)
    }
    const start = handle(s, 1),
      end = handle(t, -1)
    return rounded([s, ...orthogonal(start, end, axis, padded), t], 9)
  }
  const arm = Math.min(
    140,
    Math.max(36, Math.hypot(t[0] - s[0], t[1] - s[1]) * 0.38),
  )
  const p = advance(s, arm),
    q = advance(t, -arm)
  p[1 - axis] += shift
  q[1 - axis] += shift
  const obstacles = rects
    .filter((r) => r !== a && r !== b)
    .map(([x, y, u, v]) => [x - 16, y - 16, u + 16, v + 16])
  let last = s
  for (let j = 1; j <= 24; j++) {
    const f = j / 24,
      g = 1 - f
    const next = s.map(
      (n, i) =>
        g ** 3 * n +
        3 * g * g * f * p[i] +
        3 * g * f * f * q[i] +
        f ** 3 * t[i],
    )
    if (obstacles.some((r) => intersects(last, next, r))) {
      const pts = [s, ...detour(advance(s, 10), advance(t, -10), obstacles), t]
      let d = 'M' + s
      for (let i = 1; i < pts.length - 1; i++) {
        const c = pts[i],
          near = (z) =>
            c.map(
              (n, k) =>
                n +
                (z[k] - n) *
                  Math.min(0.45, 32 / Math.hypot(z[0] - c[0], z[1] - c[1])),
            )
        d += 'L' + near(pts[i - 1]) + 'Q' + c + ' ' + near(pts[i + 1])
      }
      return d + 'L' + t
    }
    last = next
  }
  return 'M' + s + 'C' + p + ' ' + q + ' ' + t
}
export function draw(svg, els, edges, chosen, routes) {
  svg.innerHTML = defs()
  for (const el of els.values()) {
    el.style.minWidth = ''
    el.style.minHeight = ''
  }
  const boxes = new Map(
    [...els].map(([id, el]) => [
      id,
      [
        el.offsetLeft,
        el.offsetTop,
        el.offsetLeft + el.offsetWidth,
        el.offsetTop + el.offsetHeight,
      ],
    ]),
  )
  const links = endpoints(
    boxes,
    edges,
    svg.parentElement.classList.contains('tiny'),
  )
  for (const [id, [left, top, right, bottom]] of boxes) {
    const el = els.get(id)
    if (right - left > el.offsetWidth) el.style.minWidth = right - left + 'px'
    if (bottom - top > el.offsetHeight) el.style.minHeight = bottom - top + 'px'
  }
  for (const e of edges) {
    const a = boxes.get(e.from),
      b = boxes.get(e.to)
    if (!a || !b) continue
    const group = edges.filter(
      (o) => [e.from, e.to].includes(o.from) && [e.from, e.to].includes(o.to),
    )
    // The two cubic controls contribute 3/4 of the midpoint displacement.
    const link = links.get(e)
    const axis = link.horizontal ? 1 : 0
    const midpoint = ({ s, t }) => (s[axis] + t[axis]) / 2
    const center =
      (midpoint(links.get(group[0])) + midpoint(links.get(group.at(-1)))) / 2
    const desired = center + 14 * (group.indexOf(e) - (group.length - 1) / 2)
    const shift = (desired - midpoint(link)) / 0.75
    const i = types.includes(e.type) ? types.indexOf(e.type) : 5
    const cached = routes?.get(e.id)
    const points =
      cached?.from === e.from &&
      cached.to === e.to &&
      !svg.parentElement.classList.contains('tiny')
        ? cached.points
        : undefined
    const d = route(a, b, [...boxes.values()], shift, link, i, e.shape, points)
    const color = 'var(--' + colors[i] + ')'
    svg.insertAdjacentHTML(
      'beforeend',
      `<g class="edge ${chosen.has(e.id) ? 'chosen' : ''} ${e.ghost ? 'ghost' : ''} ${e.skip ? 'skip' : ''}" aria-label="${typeLabels[i] || '旧版关系'}">${path(d, i)}<path d="${d}" fill="none" stroke="transparent" stroke-width="14"/></g>`,
    )
    const g = svg.lastChild,
      line = g.firstChild,
      m = line.getPointAtLength(line.getTotalLength() / 2)
    g.dataset.id = e.id
    g.dataset.shape = e.shape ?? 'elbow'
    const halo = line.cloneNode()
    halo.removeAttribute('marker-start')
    halo.removeAttribute('marker-end')
    halo.setAttribute('stroke-width', '6')
    halo.setAttribute('class', 'halo')
    g.prepend(halo)
    g.dataset.type = i === 5 ? 'legacy' : e.type
    decorate(line, i)
    g.insertAdjacentHTML(
      'beforeend',
      `<g transform="translate(${m.x} ${m.y})"><g class="badge"><circle r="10" fill="var(--surface)" stroke="${color}"/><text y="4" text-anchor="middle" fill="${color}">${'因序若=≠旧'[i]}</text></g>${e.note ? '<circle class="hint" r="2" stroke="var(--canvas)" stroke-width="2" paint-order="stroke" fill="' + color + '"/>' : ''}</g>`,
    )
    if (e.note) {
      g.lastChild.insertAdjacentHTML(
        'beforeend',
        '<text class="note" y="28" text-anchor="middle" fill="var(--ink)"></text>',
      )
      g.lastChild.lastChild.textContent = e.note
    }
  }
}
