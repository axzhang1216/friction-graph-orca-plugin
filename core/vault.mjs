import {validateQoc} from './public/qoc.js'
import path from 'node:path'
import { states } from './public/logic.js'
import fs from 'node:fs'
import { parse, stringify } from './yaml.js'
import { blank, kinds, types, shapes } from './public/model.js'
export const filePattern = /^[\w-]+\.(png|jpg|webp|gif|svg)$/
export function validate(g) {
  validateQoc(g)
  const ids = new Set()
  for (const o of [...g.nodes, ...g.edges, ...g.assets]) {
    if (typeof o.id !== 'string' || !/^[\w-]+$/.test(o.id) || ids.has(o.id))
      throw Error('id')
    ids.add(o.id)
  }
  const has = (id) => g.nodes.some((n) => n.id === id)
  const point = (o) => Number.isFinite(o.x) && Number.isFinite(o.y)
  if (
    typeof g.raw !== 'string' ||
    !Array.isArray(g.order) ||
    g.order.some((i) => !has(i))
  )
    throw Error('note')
  for (const n of g.nodes)
    if (
      !point(n) ||
      typeof n.text !== 'string' ||
      !kinds.includes(n.kind) ||
      (n.gate !== undefined && !['and', 'or'].includes(n.gate)) ||
      (n.state !== undefined && ![...states, 0, 1, 2, 3].includes(n.state))
    )
      throw Error('node')
  for (const e of g.edges)
    if (
      !has(e.from) ||
      !has(e.to) ||
      e.from === e.to ||
      (e.shape !== undefined && !shapes.includes(e.shape)) ||
      (!types.includes(e.type) && e.type !== 'state')
    )
      throw Error('edge')
  for (const a of g.assets)
    if (
      (a.node ? !has(a.node) : !point(a)) ||
      !(a.kind === 'text'
        ? typeof a.text === 'string'
        : ['image', 'sketch', 'screen'].includes(a.kind) &&
          filePattern.test(a.file))
    )
      throw Error('asset')
  return g
}
export function encode(g) {
  validate(g)
  const { raw, ...graph } = g
  return (
    '---\n' +
    stringify({ ...graph, format: 'friction-1' }, { lineWidth: 0 }) +
    '---\n' +
    raw
  )
}
function legacy(s) {
  const m = s.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)
  if (!m || !/^format:\s*['"]?friction-1['"]?\s*(?:#.*)?$/m.test(m[1]))
    return null
  const { format, ...data } = parse(m[1]) || {}
  if (format !== 'friction-1') return null
  return validate({ ...data, raw: s.slice(m[0].length) })
}

export function decode(s) {
  s = s.replaceAll('\r\n', '\n')
  return legacy(s) ?? { ...blank(), raw: s }
}

// Legacy codec above is retained for imports and migration fixtures.
export function layers(g) {
  validate(g)
  const { raw, nodes, assets, edges, order, view, format, audit, ...metadata } =
    g
  const strip = ({ x, y, width, height, anchorId, ghost, skip, ...item }) =>
    item
  const positions = (items) =>
    Object.fromEntries(items.map(({ id, x, y }) => [id, { x, y }]))
  const graph = {
    format: 'friction-graph-2',
    ...metadata,
    nodes: nodes.map(strip),
    edges: edges.map(({ shape, ...edge }) =>
      shape && shape !== 'elbow' ? { ...edge, shape } : edge,
    ),
    assets: assets.map(strip),
    order,
  }
  const layout = {
    format: 'friction-layout-2',
    nodes: positions(nodes),
    assets: positions(assets.filter((a) => !a.node)),
    view,
  }
  return [
    stringify(graph, { lineWidth: 0 }),
    JSON.stringify(layout, null, 2) + '\n',
    raw,
  ]
}
function parts(base) {
  return ['.graph.yaml', '.layout.json', '.md'].map((ext) => base + ext)
}
export function read(file) {
  const info = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!info) return null
  if (!info.isFile()) throw Error('unsafe file')
  return fs.readFileSync(file, 'utf8')
}
export function replace(file, content) {
  if (content === null) {
    fs.rmSync(file, { force: true })
    return
  }
  const tmp = file + '.' + crypto.randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, content, { flag: 'wx', flush: true })
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}
// Synchronous access serializes the single local server's readers and writers.
// Recover the old snapshot if the process stopped before the commit point.
function recover(base) {
  const journal = base + '.txn'
  const pending = read(journal)
  if (pending === null) return
  const previous = JSON.parse(pending)
  if (
    !Array.isArray(previous) ||
    previous.length !== 3 ||
    previous.some((v) => v !== null && typeof v !== 'string')
  )
    throw Error('journal')
  parts(base).forEach((file, i) => {
    if (read(file) !== previous[i]) replace(file, previous[i])
  })
  fs.unlinkSync(journal)
}
export function readNote(base) {
  recover(base)
  const [yaml, json, raw] = parts(base).map(read)
  if (yaml === null && json === null)
    return raw === null ? blank() : decode(raw)
  if (raw === null || yaml === null || json === null)
    throw Error('incomplete snapshot')
  const { format, ...graph } = parse(yaml)
  const layout = JSON.parse(json)
  if (format !== 'friction-graph-2' || layout.format !== 'friction-layout-2')
    throw Error('format')
  function place(item, coords) {
    const { x, y } = coords[item.id] || {}
    return { ...item, x, y }
  }
  graph.nodes = graph.nodes.map((n) => place(n, layout.nodes))
  graph.assets = graph.assets.map((a) => (a.node ? a : place(a, layout.assets)))
  if (layout.view !== undefined) graph.view = layout.view
  return validate({ ...graph, raw: raw.replaceAll('\r\n', '\n') })
}
// Recover interrupted creates/deletes even if the Markdown name is currently absent.
export function recoverNotes(root, safe) {
  for (const file of fs.readdirSync(root, { withFileTypes: true })) {
    if (file.isFile() && file.name.endsWith('.txn')) {
      const name = file.name.slice(0, -4)
      if (safe(name)) recover(root + '/' + name)
    }
  }
}
export function writeNote(base, g) {
  recover(base)
  const next = g === null ? [null, null, null] : layers(g)
  const files = parts(base)
  const previous = files.map(read)
  // Keep hand-formatted YAML and line endings intact on layout-only saves.
  if (
    g &&
    previous[0] &&
    previous[0] !== next[0] &&
    previous[1] &&
    previous[2] !== null &&
    layers(readNote(base))[0] === next[0]
  )
    next[0] = previous[0]
  if (g && previous[2]?.replaceAll('\r\n', '\n') === next[2])
    next[2] = previous[2]
  if (previous.every((v, i) => v === next[i])) return
  if (g && previous[0] === next[0] && previous[2] === next[2])
    return replace(files[1], next[1])
  if (
    g !== null &&
    previous[0] === null &&
    previous[1] === null &&
    previous[2] !== null &&
    legacy(previous[2].replaceAll('\r\n', '\n'))
  ) {
    const bak = base + '.md.bak'
    if (read(bak) === null) {
      const tmp = bak + '.' + crypto.randomUUID() + '.tmp'
      try {
        fs.writeFileSync(tmp, previous[2], { flag: 'wx', flush: true })
        fs.linkSync(tmp, bak)
      } finally {
        fs.rmSync(tmp, { force: true })
      }
    }
  }
  replace(base + '.txn', JSON.stringify(previous))
  try {
    files.forEach((file, i) => {
      if (previous[i] !== next[i]) replace(file, next[i])
    })
    fs.unlinkSync(base + '.txn')
  } catch (error) {
    recover(base)
    throw error
  }
}

const validPart = (s) =>
  /^[\p{L}\p{N}_ -]{1,100}$/u.test(s) &&
  s.trim() === s &&
  !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(s)
export function normalizeName(name) {
  if (typeof name !== 'string' || !name.split(/[\\/]/).every(validPart))
    throw Error('Invalid note')
  return name.replaceAll('\\', '/')
}
const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false })
function folder(dir, create) {
  if (create && !stat(dir)) fs.mkdirSync(dir)
  const info = stat(dir)
  if (info && !info.isDirectory()) throw Error('Unsafe directory')
}
export function notePath(root, name, create = false) {
  const parts = normalizeName(name).split('/')
  const leaf = parts.pop()
  let dir = root
  for (const part of parts) {
    dir = path.join(dir, part)
    folder(dir, create)
  }
  return path.join(dir, leaf)
}
export function names(root, suffix = '.md', prefix = '') {
  const result = []
  recoverNotes(root, validPart)
  for (const f of fs.readdirSync(root, { withFileTypes: true })) {
    if (f.isDirectory() && validPart(f.name))
      result.push(
        ...names(path.join(root, f.name), suffix, prefix + f.name + '/'),
      )
    if (f.isFile() && f.name.endsWith(suffix)) {
      const leaf = f.name.slice(0, -suffix.length)
      if (validPart(leaf)) result.push(prefix + leaf)
    }
  }
  return result
}
const companions = (base) => [
  ...parts(base),
  base + '.audit.json',
  base + '.md.bak',
]
export function listNotes(root) {
  return names(root)
    .map((name) => {
      const base = notePath(root, name)
      const raw = read(base + '.md')
        .replace(/^---\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)/, '')
        .trim()
      const preview = raw.split(/[。！？\r\n]/)[0].slice(0, 160) || name
      const title =
        raw.match(/^# +(.+)$/m)?.[1] ||
        name
          .split('/')
          .pop()
          .replace(/-[0-9a-f-]{36}$/, '')
      const files = parts(base).map(stat)
      return {
        name,
        folder: name.split('/').slice(0, -1).join('/'),
        title,
        preview,
        updatedAt: Math.max(...files.map((f) => f?.mtimeMs || 0)),
        hasGraph: !!files[0]?.isFile(),
      }
    })
    .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))
}
function unused(base) {
  if ([...companions(base), base + '.txn'].some(stat))
    throw Error('Note exists')
}
export function createNote(root, name, g = blank()) {
  name = normalizeName(name)
  const base = notePath(root, name, true)
  unused(base)
  writeNote(base, g)
  return { name }
}
// Publish every destination exclusively before unlinking any original.
// Keep rollback copies available until the last unlink succeeds.
function move(base, target) {
  recover(base)
  unused(target)
  if (!stat(base + '.md')?.isFile()) throw Error('Missing note')
  const dest = companions(target),
    linked = [],
    removed = []
  try {
    companions(base).forEach((file, i) => {
      const info = stat(file)
      if (!info) return
      if (!info.isFile()) throw Error('Unsafe file')
      fs.linkSync(file, dest[i])
      linked.push([file, dest[i]])
    })
    for (const pair of linked) {
      fs.unlinkSync(pair[0])
      removed.push(pair)
    }
  } catch (e) {
    for (const [src, dst] of removed) fs.linkSync(dst, src)
    for (const [, dst] of linked) fs.unlinkSync(dst)
    throw e
  }
}
export function renameNote(root, oldName, newName) {
  const name = normalizeName(newName)
  move(notePath(root, oldName), notePath(root, name, true))
  return { name }
}
export function deleteNote(root, name) {
  const base = notePath(root, name)
  const trash = path.join(root, '.trash')
  folder(trash, true)
  const dir = path.join(trash, Date.now() + '_' + crypto.randomUUID())
  fs.mkdirSync(dir)
  move(base, notePath(dir, name, true))
  return {}
}
