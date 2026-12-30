import { emptyQoc, validateQoc, pair, nextCode } from './qoc.js'
import { shapes } from './model.js'
import { parse, stringify } from './yaml.js'
import { transport as io, request, getNote, saveNote } from './transport.js'

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
function mergeFields(base, outside, mine) {
  const result = { ...outside }
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if (same(mine[key], base[key])) continue
    if (Object.hasOwn(mine, key)) result[key] = mine[key]
    else delete result[key]
  }
  return result
}
function mergeRows(base = [], outside = [], mine = []) {
  const index = (rows) => new Map(rows.map((r) => [r.id, r]))
  const before = index(base),
    other = index(outside),
    local = index(mine)
  const rows = []
  for (const id of new Set([...other.keys(), ...local.keys()])) {
    const b = before.get(id),
      a = other.get(id),
      m = local.get(id)
    if (a && m) rows.push(mergeFields(b || {}, a, m))
    else if (a && !same(a, b)) rows.push(a)
    else if (m && !same(m, b)) rows.push(m)
  }
  return rows
}
export function merge(base, outside, mine) {
  const result = mergeFields(base, outside, mine)
  for (const key of ['nodes', 'edges', 'assets'])
    result[key] = mergeRows(base[key], outside[key], mine[key])
  if (result.qoc) {
    const d = emptyQoc()
    for (const k of Object.keys(d))
      d[k] = mergeRows(base.qoc?.[k], outside.qoc?.[k], mine.qoc?.[k])
    const questions = new Set(d.questions.map((q) => q.id))
    for (const q of d.questions)
      if (!questions.has(q.parentId)) delete q.parentId
    d.options = d.options.filter((o) => questions.has(o.questionId))
    const codes = new Set()
    for (const c of d.criteria) {
      if (codes.has(c.code)) c.code = nextCode(d)
      codes.add(c.code)
    }
    const cells = new Map()
    for (const a of d.assessments)
      if (
        d.options.some((o) => o.id === a.optionId) &&
        d.criteria.some((c) => c.id === a.criterionId)
      )
        cells.set(pair(a.optionId, a.criterionId), a)
    d.assessments = [...cells.values()]
    result.qoc = d
  }
  const ids = new Set(result.nodes.map((n) => n.id))
  result.edges = result.edges.filter((e) => ids.has(e.from) && ids.has(e.to))
  result.assets = result.assets.filter((a) => !a.node || ids.has(a.node))
  result.order = (result.order || []).filter((id) => ids.has(id))
  return result
}
export function startSession(doc) {
  return doc.session({
    decode(content) {
      const value = parse(content.text)
      if (
        value?.format !== 'friction-graph-2' ||
        !Array.isArray(value.nodes) ||
        !Array.isArray(value.edges) ||
        value.edges.some(
          (e) => e.shape !== undefined && !shapes.includes(e.shape),
        )
      )
        throw Error('Invalid graph')
      validateQoc(value)
      return { assets: [], order: [], ...value }
    },
    encode: (value) => ({
      kind: 'text',
      text: stringify(value, { lineWidth: 0 }),
    }),
    merge,
  })
}
function graph({ raw, view, audit, ...rest }) {
  const strip = ({ x, y, ...data }) => data
  // Keep key order stable so moving nodes never dirties the graph editor.
  return {
    ...rest,
    nodes: rest.nodes.map(strip),
    assets: rest.assets.map(strip),
  }
}
export function combine(scene, g) {
  const map = new Map([...g.nodes, ...g.assets].map((o) => [o.id, o]))
  function place(o, i) {
    const coords = map.get(o.id)
    return {
      ...o,
      x: coords?.x ?? 48 + 304 * (i % 3),
      y: coords?.y ?? 56 + 136 * Math.floor(i / 3),
    }
  }
  return {
    ...scene,
    raw: g.raw,
    view: g.view,
    nodes: scene.nodes.map(place),
    assets: scene.assets.map((a, i) => (a.node ? a : place(a, i))),
  }
}
const coordinates = (table) =>
  Object.entries(table || {}).map(([id, xy]) => ({ id, ...xy }))
export function connect(orca) {
  const doc = io.editor ? orca.document : null
  let session, notify, token, baseRaw, previousView, associated, draftId
  io.onCommand = (fn) => {
    notify = fn
    orca.plugin.on('fg.audit', (name) => fn('audit', name))
    if (!doc) orca.plugin.on('fg.picker', () => fn('picker'))
  }
  io.currentAudit = (name) => request('currentAudit', { name, vault: token })
  io.combine = combine
  io.view = (view) => {
    if (doc && 'setViewState' in doc && !same(previousView, view)) {
      previousView = view
      doc.setViewState(view)
    }
  }
  io.start = async () => {
    if (!doc) return null
    session = await startSession(doc)
    session.onReplace((value) => notify('replace', value))
    const { content } = await doc.get()
    associated = await request('editorLoad', { text: content.text })
    io.vault = token = associated?.vault
    io.unbound = !associated
    draftId = session.value.draftId
    return associated?.name || '未命名'
  }
  io.getNote = async (name) => {
    if (!doc) {
      const { vault, ...data } = await getNote(name)
      io.vault = token = vault
      return data
    }
    const draft = draftId ? await request('getDraft', { id: draftId }) : null
    const layout = associated?.layout?.format
      ? associated.layout
      : draft?.layout || {}
    baseRaw = associated?.raw ?? ''
    previousView = 'getViewState' in doc ? await doc.getViewState() : null
    const g = combine(session.value, {
      raw: baseRaw || draft?.raw || '',
      view: previousView || layout.view,
      nodes: coordinates(layout.nodes),
      assets: coordinates(layout.assets),
    })
    return { ...g, audit: associated?.audit }
  }
  io.saveNote = async (name, g, options) => {
    if (!doc) return saveNote(name, g, { ...options, vault: token })
    if (session.readOnly) throw Error('Read only')
    const value = graph(g)
    if (!associated) {
      draftId ??= crypto.randomUUID()
      value.draftId = draftId
    } else delete value.draftId
    if (!same(value, session.value)) {
      session.change(value)
      await session.flush()
    }
    if (!associated) return request('saveDraft', { id: draftId, g })
    await request('editorSave', {
      name,
      g: combine(session.value, g),
      vault: token,
      previousRaw: baseRaw,
    })
    baseRaw = g.raw
    if (draftId) {
      await request('deleteDraft', { id: draftId })
      draftId = null
    }
  }
}
if (globalThis.orca?.plugin?.request) connect(globalThis.orca)
