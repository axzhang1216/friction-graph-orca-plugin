import './session.js'
import {
  emptyQoc,
  cards,
  states,
  weights,
  signs,
  analyze,
  assess,
  pair,
  nextCode,
  layoutQoc,
  summary,
} from './qoc.js'
import { transport as io } from './transport.js'
import { propagate, conflicts, ownState, supports } from './logic.js'
import { incrementalLayout, autoArrange, translate } from './layout.js'
import {
  autosave,
  nextName,
  graphMode,
  swapSnapshot,
  shapes,
  types,
  typeLabels,
  symmetric,
  kinds,
  id,
  blank,
  measure,
  annotate,
  outline,
  markdown,
} from './model.js'
import { rounded, draw, sample, marquee, pathHits } from './lines.js'
const $ = (s) => document.querySelector(s)
const raw = $('#raw'),
  mirror = $('#mirror'),
  main = $('main'),
  world = $('#world'),
  nodes = $('#nodes'),
  lines = $('#lines'),
  panel = $('#outline'),
  menu = $('section'),
  nav = $('nav'),
  drawer = $('#drawer'),
  divider = $('#divider')
function add(parent, tag, cls = '', text = '') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  parent.append(el)
  return el
}
function button(parent, text, fn, cls = '') {
  const b = add(parent, 'button', cls, text)
  b.onmousedown = (e) => e.preventDefault()
  b.onclick = fn
  return b
}
// Some IMEs report only keyCode 229 at the edges of composition.
let composing = null,
  pendingRender = false,
  replacement
const ime = (e) => e.isComposing || e.keyCode === 229 || !!composing
document.addEventListener(
  'compositionstart',
  (e) => {
    composing = e.target
    setSpace(false)
    dismissSelection()
    if (composing === raw) raw.classList.add('composing')
  },
  true,
)
document.addEventListener(
  'compositionend',
  (e) => {
    composing = null
    raw.classList.remove('composing')
    const field = e.target
    if (!editing && replacement) applyReplacement()
    field.oninput?.()
    if (document.activeElement !== field) field.onblur?.()
    if (!editing && pendingRender) render()
  },
  true,
)

function applyReplacement() {
  g = io.combine(replacement, g)
  replacement = null
  selected.clear()
  chosen.clear()
  edge = asset = null
  if (!menu.contains(document.activeElement)) hide()
  undo = []
  redo = []
  render()
}
let name,
  g = blank(),
  selected = new Set(),
  chosen = new Set(),
  selecting = false,
  edge,
  asset,
  preview,
  request,
  busy = false,
  failed = false,
  unsaved = false,
  exported = false
let z = 1,
  x = 0,
  y = 0,
  space = false,
  lastType = 0,
  undo = [],
  redo = [],
  version = 0,
  scope,
  editing
const els = new Map(),
  snap = (n) => Math.round(n / 8) * 8
const allNodes = () =>
  isQoc() ? cards(g.qoc ?? emptyQoc()) : g.nodes.concat(preview?.nodes || [])
const allEdges = () => g.edges.concat(preview?.edges || [])
const getNode = (k) => allNodes().find((n) => n.id === k)
const getEdge = () => allEdges().find((e) => e.id === edge)
const first = () => getNode([...selected][0])
let uploads = 0
const retryUploads = []
const storage = autosave(
  window,
  () => ({
    name,
    g: {
      ...g,
      view: initialView
        ? {
            ...qView(),
            arrangeDirection: direction(),
            zoom: initialView.z,
            pan: { x: initialView.x, y: initialView.y },
            drawerCollapsed: initialView.closed,
          }
        : {
            ...qView(),
            arrangeDirection: direction(),
            zoom: z,
            pan: { x, y },
            drawerCollapsed: drawer.hidden,
          },
    },
    uploads: uploads + retryUploads.length,
  }),
  () => {
    if (editing && !composing) document.activeElement.blur()
  },
  (failed) => {
    unsaved = failed
    toolbar()
  },
)
const { save } = storage
function reset() {
  selected.clear()
  chosen.clear()
  edge = asset = null
  hide()
}
function history(camera) {
  undo.push({ graph: structuredClone(g), camera })
  if (undo.length > 80) undo.shift()
  redo = []
}
function change(fn) {
  history()
  fn()
  render()
  save()
}
function restore(from, to) {
  if (!from.length) return
  const snapshot = swapSnapshot(from, to, g, { x, y, z })
  g = snapshot.graph
  if (snapshot.camera) ({ x, y, z } = snapshot.camera)
  cancel()
  reset()
  raw.value = g.raw
  render()
  save()
}
function cancel() {
  version++
  busy = failed = false
  step = 0
  segments = []
  statements = []
  initialView = null
  review.inert = false
  review.hidden = true
  main.classList.remove('reviewing')
  focal = undefined
  preview = request = null
  raw.readOnly = false
}
async function openNote(key) {
  if (composing || uploads || retryUploads.length) return
  if (io.editor && name && key !== name) {
    if (!(await flushNote())) return
    await io.openInEditor(key)
    hide()
    return
  }
  if (name) {
    await storage.drain()
    if (unsaved || storage.pending) return
  }
  const before = storage.revision
  const data = await io.getNote(key)
  if (composing || storage.pending || storage.revision !== before || uploads)
    return
  cancel()
  reset()
  audit = data.audit
  delete data.audit
  filter = '全部'
  baseline = null
  showGaps = false
  g = data
  if (g.view) delete g.view.routes
  name = key
  undo = []
  redo = []
  x = g.view?.pan?.x ?? 0
  y = g.view?.pan?.y ?? 0
  z = g.view?.zoom ?? 1
  toggleDrawer(
    g.view?.drawerCollapsed ?? (io.embedded && innerWidth < 720),
    false,
  )
  document.title = name + '.md'
  raw.value = g.raw
  scope = null
  if (io.embedded) panel.hidden = true
  if (!io.embedded) location.hash = encodeURIComponent(name)
  document.body.classList.remove('no-note')
  updateLibraryTitle()
  if (!library.hidden) await refreshLibrary()
  render()
  if (!composing && !drawer.hidden && !io.embedded) raw.focus()
}
function hide() {
  if (composing && menu.contains(composing)) return
  menu.hidden = true
  menu.className = ''
  menu.replaceChildren()
}
function popup(px, py, cls = '') {
  menu.className = cls
  menu.hidden = false
  menu.style.left =
    Math.max(0, Math.min(px, innerWidth - menu.offsetWidth - 8)) + 'px'
  menu.style.top =
    Math.max(0, Math.min(py, innerHeight - menu.offsetHeight - 8)) + 'px'
}
async function picker() {
  hide()
  const list = await io.listNotes()
  if (composing) return
  if (list === null) {
    add(menu, 'div', 'empty-vault', '未设置笔记目录')
    popup(16, 60)
    return
  }
  const input = add(menu, 'input', 'note-search'),
    items = add(menu, 'div')
  function filter() {
    items.replaceChildren()
    for (const n of list.filter((n) =>
      [n.name, n.title, n.preview].some((t) => t.includes(input.value)),
    ))
      button(
        items,
        (n.folder ? n.name + ' · ' : '') +
          (n.preview || n.title).replace(/^#{1,6}[ \t]+/, ''),
        () => openNote(n.name),
      )
  }
  input.oninput = () => {
    if (!composing) filter()
  }
  input.onkeydown = (e) => {
    if (ime(e)) return
    if (e.key === 'Enter') items.querySelector('button')?.click()
  }
  filter()
  input.style.width = '280px'
  popup(Math.max(4, innerWidth / 2 - 144), Math.min(80, innerHeight * 0.12))
  input.focus()
}
// Keep source offsets intact. Trim each line independently so list markers
// and blank lines between two omitted sentences don't get an underline.
function lostWords({ start, end }) {
  const spans = []
  for (const line of g.raw.slice(start, end).matchAll(/[^\r\n]+/g)) {
    const content = line[0].replace(/^\s*\d+[.)]\s+/, '')
    const words = content.match(/[\p{L}\p{N}](?:.*[\p{L}\p{N}])?/u)
    if (!words) continue
    const offset =
      start + line.index + line[0].length - content.length + words.index
    spans.push({ start: offset, end: offset + words[0].length, cls: 'lost' })
  }
  return spans
}
// Text is always inserted as text nodes. Offsets refer to the original
// UTF-16 string, including delimiters omitted in reading mode.
function inline(
  parent,
  text,
  base = 0,
  editing = false,
  spans = [],
  literal = false,
) {
  function piece(value, offset, cls = '', tag = 'span', target) {
    if (!value) return
    const start = base + offset,
      end = start + value.length
    const overlapping = spans.filter((s) => s.end > start && s.start < end)
    const cuts = new Set([start, end])
    for (const s of overlapping) {
      cuts.add(Math.max(start, s.start))
      cuts.add(Math.min(end, s.end))
    }
    let pos = start
    for (const stop of [...cuts].sort((a, b) => a - b)) {
      if (stop === pos) continue
      const classes = [
        cls,
        ...overlapping
          .filter((s) => s.start <= pos && pos < s.end)
          .map((s) => s.cls),
      ]
      const el = add(
        parent,
        tag,
        classes.join(' ').trim(),
        value.slice(pos - start, stop - start),
      )
      if (target && cls === 'wiki') bindWiki(el, target)
      if (target && cls === 'wiki external') {
        el.href = target
        el.onclick = (e) => {
          e.preventDefault()
          e.stopPropagation()
          io.openExternal(target).catch(() => {})
        }
      }
      el.dataset.start = pos
      el.dataset.end = stop
      pos = stop
    }
  }
  if (literal) return piece(text, 0, 'code')
  const tokens =
    /!?\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\([^\s)]+\)|(?:https?:\/\/|mailto:)[^\s<>"\x60，。！？；、）]+|(\*{1,3}|_{1,3}|~~|==|\x60)[^\n]+?\1|#[\p{L}\p{N}_/-]+/giu
  const formats = {
    '*': ['slant', 'em'],
    _: ['slant', 'em'],
    '**': ['weight', 'strong'],
    __: ['weight', 'strong'],
    '***': ['weight slant', 'strong'],
    ___: ['weight slant', 'strong'],
    '~~': ['strike', 'del'],
    '==': ['highlight', 'mark'],
    '\x60': ['code', 'code'],
  }
  let cursor = 0
  for (const m of text.matchAll(tokens)) {
    const i = m.index,
      delimiter = m[1]
    let v = m[0]
    piece(text.slice(cursor, i), cursor)
    if (/^(?:https?:|mailto:)/i.test(v)) v = v.replace(/[.,;:!?)\]]+$/, '')
    const link = v.match(/^\[([^\]]+)\]\((.+)\)$/)
    const [a, b, cls, tag] = delimiter
      ? [delimiter.length, delimiter.length, ...formats[delimiter]]
      : v.startsWith('!')
        ? [3, 2, 'file']
        : v.startsWith('[[')
          ? [2, 2, 'wiki']
          : v.startsWith('#')
            ? [0, 0, 'tag']
            : link
              ? [1, link[2].length + 3, 'wiki external', 'a']
              : [0, 0, 'wiki external', 'a']
    const url = link?.[2] || v
    if (cls === 'wiki external' && !io.safeExternal(url)) {
      piece(v, i)
      cursor = i + v.length
      continue
    }
    if (editing) piece(v.slice(0, a), i, 'md')
    const inner = v.slice(a, v.length - b)
    if (!editing && cls === 'wiki') {
      const [target, alias] = inner.split('|')
      const label = alias || target
      piece(
        label,
        i + a + (alias ? target.length + 1 : 0),
        cls,
        'span',
        target.trim(),
      )
    } else
      piece(
        inner,
        i + a,
        cls,
        editing ? 'span' : tag,
        !editing && tag === 'a' ? url : null,
      )
    if (editing && b) piece(v.slice(-b), i + v.length - b, 'md')
    cursor = i + v.length
  }
  piece(text.slice(cursor), cursor)
}
function paint(mark) {
  if (composing === raw) return
  const reading = document.activeElement !== raw || raw.readOnly
  const changed = drawer.classList.contains('reading') !== reading
  const scroll = mirror.scrollTop
  drawer.classList.toggle('reading', reading)
  mirror.replaceChildren()
  const lost =
    step && !request.detached
      ? measure(activeRows(), g.raw, request.start, request.end).discarded
      : []
  const spans = [
    ...allNodes()
      .filter((n) => n.source)
      .map((n) => ({
        ...n.source,
        cls: n.id === focal ? 'anchor active-anchor' : 'anchor',
      })),
    ...lost.flatMap(lostWords),
    ...(mark ? [{ ...mark, cls: 'hot' }] : []),
  ]
  let start = 0,
    fence = null
  for (const line of g.raw.split('\n')) {
    const boundary = /^\s*\x60{3}/.test(line)
    if (boundary || fence) {
      if (reading) {
        if (boundary) fence = fence ? null : add(add(mirror, 'pre'), 'code')
        else {
          const row = add(fence, 'div', 'line')
          row.dataset.start = start
          row.dataset.end = start + line.length
          inline(row, line, start, false, spans, true)
        }
      } else {
        if (boundary) fence = !fence
        add(mirror, 'span', boundary ? 'md' : 'code', line)
      }
      start += line.length + 1
      if (!reading && start <= g.raw.length) mirror.append('\n')
      continue
    }
    const prefix =
      line.match(
        /^(?:#{1,6}|>|[ \t]*(?:[-*+]|\d+\.)(?:[ \t]+\[[ xX]\])?)[ \t]+/,
      )?.[0] || ''
    const task = prefix.match(/\[([ xX])\]/)
    const rule = /^ *---+ *$/.test(line)
    const heading = prefix.startsWith('#')
    const quote = prefix.startsWith('>')
    const list = prefix && !heading && !quote
    let target = mirror
    if (reading) {
      target = add(
        mirror,
        rule
          ? 'hr'
          : heading
            ? 'h' + prefix.trim().length
            : quote
              ? 'blockquote'
              : 'div',
        heading || rule ? '' : 'line' + (list && !task ? ' list' : ''),
      )
      target.dataset.start = start + prefix.length
      target.dataset.end = start + line.length
      if (task) {
        const at = start + task.index + 1
        const box = add(target, 'input')
        box.type = 'checkbox'
        box.checked = task[1] !== ' '
        box.disabled = raw.readOnly
        box.setAttribute('aria-label', line.slice(prefix.length))
        box.onchange = () => {
          if (raw.readOnly || composing) return
          raw.setRangeText(box.checked ? 'x' : ' ', at, at + 1, 'preserve')
          raw.oninput()
        }
      } else if (list)
        target.dataset.marker = /^\d/.test(prefix.trim()) ? prefix.trim() : '•'
    } else if (prefix) add(mirror, 'span', 'md', prefix)
    const formats =
      !reading && heading
        ? [...spans, { start, end: start + line.length, cls: 'weight' }]
        : spans
    if (rule) {
      if (!reading) add(mirror, 'span', 'md', line)
    } else
      inline(
        target,
        line.slice(prefix.length),
        start + prefix.length,
        !reading,
        formats,
      )
    start += line.length + 1
    if (!reading && start <= g.raw.length) mirror.append('\n')
  }
  if (!reading) mirror.append('\u200b')
  mirror.scrollTop = reading && !changed ? scroll : raw.scrollTop
  const hot = mirror.querySelector('.hot')
  if (hot) {
    hot.scrollIntoView({ block: 'nearest' })
    if (!reading) raw.scrollTop = mirror.scrollTop
  }
}
const extract = $('#extract')
let focal, selectionTimer
function mirrorOffset(node, offset) {
  if (!node || !mirror.contains(node)) return
  if (node.nodeType === Node.TEXT_NODE)
    return Number(node.parentElement.dataset.start) + offset
  return Number(
    node.childNodes[offset]?.dataset?.start ?? node.dataset.end ?? g.raw.length,
  )
}
function selectionRange() {
  let start, end
  if (document.activeElement === raw) {
    start = raw.selectionStart
    end = raw.selectionEnd
  } else {
    const s = getSelection()
    if (!s.rangeCount || s.isCollapsed) return
    const r = s.getRangeAt(0)
    start = mirrorOffset(r.startContainer, r.startOffset)
    end = mirrorOffset(r.endContainer, r.endOffset)
  }
  if (!(start < end)) return
  const text = g.raw.slice(start, end)
  if (!/[\p{L}\p{N}]/u.test(text)) return
  return {
    start: start + text.length - text.trimStart().length,
    end: end - text.length + text.trimEnd().length,
  }
}
function editRect(offset) {
  const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT)
  let pos = 0
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (pos + node.length >= offset) {
      const range = document.createRange()
      range.setStart(node, offset - pos)
      range.collapse(true)
      return range.getBoundingClientRect()
    }
    pos += node.length
  }
}
function selectionChanged() {
  if (composing) return
  clearTimeout(selectionTimer)
  extract.hidden = true
  if (request || !name || drawer.hidden) return
  const source = selectionRange()
  if (!source) {
    if (document.activeElement !== raw && getSelection().isCollapsed) return
    if (
      document.activeElement === raw &&
      raw.selectionStart === raw.selectionEnd
    )
      focusAt(raw.selectionStart)
    else clearFocus()
    return
  }
  clearFocus()
  selectionTimer = setTimeout(() => {
    if (request || drawer.hidden || !selectionRange()) return
    const rect =
      document.activeElement === raw
        ? editRect(source.end)
        : [...getSelection().getRangeAt(0).getClientRects()].at(-1)
    if (!rect || !rect.height) return
    extract.hidden = false
    extract.style.left =
      Math.max(
        8,
        Math.min(
          innerWidth - extract.offsetWidth - 8,
          rect.right - extract.offsetWidth / 2,
        ),
      ) + 'px'
    const top = Math.max(
      4,
      Math.min(innerHeight - extract.offsetHeight - 4, rect.top - 36),
    )
    extract.style.top = top + 'px'
    extract.dataset.tip =
      top < drawer.getBoundingClientRect().top + 44 ? 'below' : 'above'
    const box = extract.getBoundingClientRect()
    extract.style.setProperty('--tip-center', box.left + box.width / 2 + 'px')
  }, 100)
}
function dismissSelection() {
  clearTimeout(selectionTimer)
  extract.hidden = true
}
extract.onmousedown = (e) => e.preventDefault()
function setupExtract() {
  extract.replaceChildren()
  extract.classList.toggle('q-extract', isQoc())
  if (isQoc())
    for (const k of Object.keys(groups))
      button(extract, '成 ' + k, () => extractCard(k))
  else button(extract, '成节点', makeNode)
}
document.addEventListener('selectionchange', selectionChanged)
raw.addEventListener('select', selectionChanged)
raw.addEventListener('click', selectionChanged)
mirror.addEventListener('scroll', dismissSelection)
function focusAt(offset) {
  const n = allNodes()
    .filter(
      (n) => n.source && offset >= n.source.start && offset < n.source.end,
    )
    .sort(
      (a, b) => a.source.end - a.source.start - (b.source.end - b.source.start),
    )[0]
  setFocus(n)
}
function clearFocus() {
  setFocus(null)
}
function setFocus(n, repaint = false) {
  if (!repaint && focal === n?.id) return
  focal = n?.id
  const related = new Set()
  for (const e of isQoc() ? [] : g.edges) {
    if (n && (e.from === focal || e.to === focal))
      related.add(e.from === focal ? e.to : e.from)
  }
  els.forEach((el, k) => {
    el.classList.toggle('focal', k === focal)
    el.classList.toggle('neighbor', related.has(k))
    el.classList.toggle('dim', !!n && k !== focal && !related.has(k))
  })
  const direct = new Set(
    n && !isQoc()
      ? g.edges
          .filter((e) => e.from === focal || e.to === focal)
          .map((e) => e.id)
      : [],
  )
  for (const el of lines.querySelectorAll('.edge')) {
    el.classList.toggle('related', direct.has(el.dataset.id))
    el.classList.toggle('dim', !!n && !direct.has(el.dataset.id))
  }
  for (const el of mirror.querySelectorAll('.anchor')) {
    el.classList.toggle(
      'active-anchor',
      !!n?.source &&
        +el.dataset.start >= n.source.start &&
        +el.dataset.end <= n.source.end,
    )
  }
  if (n && !repaint) {
    if (isMatrix())
      els.get(n.id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    else follow([isQoc() ? positions[n.id] : n], true)
  }
}
function follow(items, focus = false) {
  if (!items.length) return
  const rects = items.map((n) => {
    const el = els.get(n.id)
    return {
      left: n.x * z + x,
      top: n.y * z + y,
      right: (n.x + el.offsetWidth) * z + x,
      bottom: (n.y + el.offsetHeight) * z + y,
    }
  })
  const left = Math.min(...rects.map((r) => r.left)),
    right = Math.max(...rects.map((r) => r.right))
  const top = Math.min(...rects.map((r) => r.top)),
    bottom = Math.max(...rects.map((r) => r.bottom))
  const w = main.clientWidth,
    h = main.clientHeight
  if (
    focus
      ? left >= 40 && right <= w - 40 && top >= 40 && bottom <= h - 40
      : right > 0 && left < w && bottom > 0 && top < h
  )
    return
  x += Math.max(48, (w - (right - left)) / 2) - left
  y += Math.max(48, (h - (bottom - top)) / 2) - top
  main.classList.add('following')
  transform()
  clearTimeout(follow.timer)
  follow.timer = setTimeout(() => main.classList.remove('following'), 230)
  if (!request) storage.defer()
}
function viewport() {
  const r = main.getBoundingClientRect(),
    b = nav.getBoundingClientRect()
  return {
    x,
    y,
    z,
    width: r.width,
    height: r.height,
    bar: {
      left: b.left - r.left,
      right: b.right - r.left,
      top: b.top - r.top,
      bottom: b.bottom - r.top,
    },
  }
}
function measureNodes(incoming = [], edges = g.edges) {
  return g.nodes.concat(incoming).map((n) => {
    const existing = z >= 0.7 && !incoming.includes(n) && els.get(n.id)
    const el = existing || add(main, 'div', 'node probe ' + n.kind)
    if (!existing) {
      const copy = add(el, 'div', 'copy')
      if (n.text) inline(copy, n.text)
      else add(copy, 'textarea').rows = 1
      if (edges.filter((e) => e.to === n.id && supports(e)).length >= 2)
        add(el, 'span', 'gate')
    }
    const result = { ...n, width: el.offsetWidth, height: el.offsetHeight }
    if (!existing) el.remove()
    return result
  })
}
function arrange(incoming, edges = [], anchor) {
  const links = g.edges.concat(edges)
  const placed = incrementalLayout({
    nodes: measureNodes(incoming, links),
    edges: links,
    assets: g.assets,
    lockedIds: g.nodes.map((n) => n.id),
    newIds: incoming.map((n) => n.id),
    anchorId: anchor,
    viewport: viewport(),
  })
  return incoming.map((n, i) => {
    const { x, y } = placed[g.nodes.length + i]
    return { ...n, x, y }
  })
}
function newNode(coords) {
  if (request || composing) return
  document.activeElement.blur()
  const anchor = first()?.id
  reset()
  const n = { id: id(), kind: 'statement', text: '' }
  const node = coords ? Object.assign(n, coords) : arrange([n], [], anchor)[0]
  g.nodes.push(node)
  render()
  if (!coords) follow([node])
  edit(node, true, !coords, anchor)
}
const direction = () => (g.view?.arrangeDirection === 'TB' ? 'TB' : 'LR')
let arranging = false
async function tidy(dir = direction()) {
  if (arranging || !g.nodes.length || request || composing) return
  document.activeElement.blur()
  const current = g,
    revision = storage.revision
  arranging = true
  toolbar()
  try {
    const layout = await autoArrange(measureNodes(), g.edges, g.assets, dir)
    if (
      g !== current ||
      storage.revision !== revision ||
      request ||
      editing ||
      composing ||
      main.classList.contains('drag')
    )
      return
    reset()
    clearFocus()
    const { width, bar } = viewport()
    history({ x, y, z })
    // The autosave view whitelist keeps transient routes inside undo history.
    g.view = { ...qView(), arrangeDirection: dir, routes: layout.routes }
    layout.nodes.forEach(({ x, y }, i) => Object.assign(g.nodes[i], { x, y }))
    z = Math.max(
      0.45,
      Math.min(
        1.05,
        (width - 48) / layout.width,
        (bar.top - 48) / layout.height,
      ),
    )
    x = width / 2 - (48 + layout.width / 2) * z
    y = bar.top / 2 - (48 + layout.height / 2) * z
    main.classList.add('following')
    clearTimeout(follow.timer)
    follow.timer = setTimeout(() => main.classList.remove('following'), 230)
    render()
    save()
  } finally {
    arranging = false
    toolbar()
  }
}
function makeNode() {
  const source = selectionRange()
  if (!source || request) return
  const old = g.nodes.find(
    (n) => n.source?.start === source.start && n.source.end === source.end,
  )
  dismissSelection()
  raw.blur()
  getSelection().removeAllRanges()
  reset()
  clearFocus()
  if (old) {
    setFocus(old)
    const el = els.get(old.id)
    el.classList.add('flash')
    setTimeout(() => el.classList.remove('flash'), 600)
    return
  }
  const text = g.raw.slice(source.start, source.end)
  const [n] = arrange([
    {
      id: id(),
      kind: 'statement',
      text,
      source,
      tokens: annotate(text, g.raw, source),
    },
  ])
  change(() => g.nodes.push(n))
  follow([n])
}

function formatKey(e, input) {
  const { value, selectionStart: a, selectionEnd: b } = input
  const selected = value.slice(a, b)
  const start = value.slice(0, a).lastIndexOf('\n') + 1
  const line = value.slice(start).split('\n')[0]
  const ctrl = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  if (e.altKey || input.readOnly) return
  function replace(from, to, text, left = from + text.length, right = left) {
    e.preventDefault()
    input.setSelectionRange(from, to)
    // Native insertText keeps textarea undo history.
    if (!document.execCommand(text ? 'insertText' : 'delete', false, text)) {
      input.setRangeText(text, from, to)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    input.setSelectionRange(left, right)
    return true
  }
  const mark = ctrl
    ? (e.shiftKey ? { x: '~~' } : { b: '**', i: '*', k: '[', e: '\x60' })[key]
    : selected && ['*', '\x60', '['].includes(key) && key
  if (mark) {
    const end = mark === '[' ? (ctrl ? '](url)' : ']') : mark
    const label = selected || (ctrl && key === 'k' ? '文字' : '')
    const left = a + mark.length + (ctrl && key === 'k' ? label.length + 2 : 0)
    return replace(
      a,
      b,
      mark + label + end,
      left,
      left + (ctrl && key === 'k' ? 3 : label.length),
    )
  }
  if (input !== raw) return
  if (ctrl && !e.shiftKey && /^[123]$/.test(key)) {
    const old = line.match(/^#{1,6} +/)?.[0] || ''
    const heading = '#'.repeat(+key) + ' '
    const next = heading === old ? '' : heading
    const move = (pos) =>
      Math.max(start + old.length, pos) + next.length - old.length
    return replace(start, start + old.length, next, move(a), move(b))
  }
  if (ctrl || !['enter', 'tab'].includes(key)) return
  const prefix = line.match(/^([ \t]*)([-*+>]|\d+\.)([ \t]+)(\[[ xX]\][ \t]+)?/)
  if (!prefix) return
  if (key === 'tab' && prefix[2] !== '>') {
    const remove = e.shiftKey ? Math.min(prefix[1].length, 2) : 0
    const indent = e.shiftKey ? '' : '  '
    const delta = indent.length - remove
    if (!delta) {
      e.preventDefault()
      return true
    }
    return replace(
      start,
      start + remove,
      indent,
      Math.max(start, a + delta),
      Math.max(start, b + delta),
    )
  }
  if (key !== 'enter' || e.shiftKey || selected || a < start + prefix[0].length)
    return
  if (!line.slice(prefix[0].length).trim())
    return replace(start, start + line.length, '')
  const marker = prefix[2].replace(/^\d+/, (n) => String(Number(n) + 1))
  return replace(
    a,
    b,
    '\n' + prefix[1] + marker + prefix[3] + (prefix[4] ? '[ ] ' : ''),
  )
}
raw.onkeydown = (e) => {
  if (ime(e)) return
  if (formatKey(e, raw)) e.stopPropagation()
}
raw.onfocus = () => paint()
raw.onblur = () => {
  dismissSelection()
  clearFocus()
  paint()
}
raw.onscroll = () => {
  if (!drawer.classList.contains('reading')) mirror.scrollTop = raw.scrollTop
}
raw.oninput = () => {
  if (composing) return
  if (g.raw === raw.value) return paint()
  clearFocus()
  if (!storage.scheduled) history()
  cancel()
  const old = g.raw
  g.raw = raw.value
  for (const n of [...g.nodes, ...(g.qoc ? cards(g.qoc) : [])])
    if (n.source) {
      const quote = old.slice(n.source.start, n.source.end)
      const at =
        g.raw.slice(n.source.start, n.source.end) === quote
          ? n.source.start
          : g.raw.indexOf(quote)
      if (at < 0) delete n.source
      else n.source = { start: at, end: at + quote.length }
    }
  storage.defer()
  paint()
  toolbar()
}
function offsetAt(e) {
  const p =
    document.caretPositionFromPoint?.(e.clientX, e.clientY) ||
    document.caretRangeFromPoint?.(e.clientX, e.clientY)
  const node = p?.offsetNode || p?.startContainer
  if (node?.nodeType === Node.TEXT_NODE && mirror.contains(node)) {
    const range = node.parentElement.dataset
    return Math.min(+range.end, +range.start + (p.offset ?? p.startOffset))
  }
  const row = e.target.closest('[data-start]')
  if (!row)
    return e.clientY < mirror.getBoundingClientRect().top + 40
      ? 0
      : g.raw.length
  return e.clientX <= row.getBoundingClientRect().left + 24
    ? +row.dataset.start
    : +row.dataset.end
}
mirror.onpointerdown = (e) => {
  if (composing || e.button || raw.readOnly || e.target.closest('a,input'))
    return
  const offset = offsetAt(e)
  window.addEventListener(
    'pointerup',
    (up) => {
      if (
        Math.hypot(up.clientX - e.clientX, up.clientY - e.clientY) > 3 ||
        raw.readOnly
      )
        return
      if (e.target.navigate) {
        e.target.navigate()
        return
      }
      getSelection().removeAllRanges()
      raw.focus({ preventScroll: true })
      raw.setSelectionRange(offset, offset)
      const target = editRect(offset)
      if (target?.height)
        raw.scrollTop += target.top - e.clientY + target.height / 2
      mirror.scrollTop = raw.scrollTop
      focusAt(offset)
    },
    { once: true },
  )
}
mirror.onmousemove = (e) => {
  if (!step || request.detached) return
  const i = offsetAt(e)
  activeRows().forEach((n, index) => {
    const el = step === 3 ? els.get(n.id) : review.children[index]
    el?.classList.toggle('hot', i >= n.source.start && i < n.source.end)
  })
}
mirror.onmouseleave = () => {
  els.forEach((el) => el.classList.remove('hot'))
  review.querySelectorAll('.hot').forEach((el) => el.classList.remove('hot'))
}
function reveal(n) {
  if (io.embedded && innerWidth < 720 && drawer.hidden) return
  if (!n?.source) return
  toggleDrawer(false)
  paint(n.source)
}
function toggleDrawer(closed = !drawer.hidden, persist = true) {
  if (persist && name && drawer.hidden !== closed) storage.defer()
  if (closed) {
    dismissSelection()
    clearFocus()
  }
  drawer.hidden = closed
  rememberView()
}
const labels = { valid: '成立', weak: '弱假设', doubt: '存疑', refuted: '证伪' }
const categories = {
  assumption: '隐含假设',
  leap: '逻辑跳跃',
  counterexample: '反例',
}
const stateBar = add(main, 'div', 'state-bar')
let audit = null,
  auditing = false,
  effective = new Map(),
  conflictFlags = new Map(),
  hoverTimer
function chooseState() {
  stateBar.replaceChildren()
  stateBar.hidden = true
  if (isQoc()) return
  const n = first()
  if (!n || selected.size !== 1 || chosen.size || request || editing || z < 0.4)
    return
  const el = els.get(n.id)
  if (!el) return
  for (const state of Object.keys(labels)) {
    const b = button(stateBar, labels[state], () => {
      if (ownState(n) === state) return
      raw.blur()
      change(() => {
        if (state === 'valid') delete n.state
        else n.state = state
      })
    })
    b.setAttribute('aria-pressed', String(ownState(n) === state))
  }
  stateBar.hidden = false
  const top = y + n.y * z
  if (top + el.offsetHeight * z < 0 || top > main.clientHeight) {
    stateBar.hidden = true
    return
  }
  place(stateBar, {
    x: Math.max(
      8,
      Math.min(
        main.clientWidth - stateBar.offsetWidth - 8,
        x + (n.x + el.offsetWidth / 2) * z - stateBar.offsetWidth / 2,
      ),
    ),
    y: Math.max(
      8,
      Math.min(
        main.clientHeight - stateBar.offsetHeight - 8,
        top > stateBar.offsetHeight + 20
          ? top - stateBar.offsetHeight - 14
          : top +
              (el.offsetHeight +
                (el.querySelector('.rack')?.offsetHeight || 0)) *
                z +
              14,
      ),
    ),
  })
}
function decorate(el, n) {
  if (n.ghost) return
  const strength = effective.get(n.id),
    own = ownState(n)
  el.dataset.effective = strength
  if (conflictFlags.has(n.id)) el.dataset.conflict = 'true'
  const inputs = g.edges.filter((e) => e.to === n.id && supports(e))
  if (inputs.length >= 2) {
    const gate = button(
      el,
      n.gate === 'or' ? '∨' : '∧',
      () => {
        if (request || editing) return
        raw.blur()
        change(() => {
          if (n.gate === 'or') delete n.gate
          else n.gate = 'or'
        })
      },
      'gate',
    )
    gate.setAttribute('aria-label', n.gate === 'or' ? '或' : '且')
  }
  if (own !== 'valid')
    add(el, 'span', 'own-state', labels[own]).dataset.level = own
  if (strength !== own) add(el, 'span', 'inherited', labels[strength])
  if (!step) reviewBadge(el, n.id, 'nodeId')
}
function near(el, cls) {
  clearTimeout(hoverTimer)
  const r = el.getBoundingClientRect()
  popup(r.left, r.bottom + 10, cls)
  const w = menu.offsetWidth,
    h = menu.offsetHeight
  const obstacles = [
    ...document.querySelectorAll(
      '.node,.rack, .audit-pin, nav, .state-bar:not([hidden])',
    ),
  ].map((item) => item.getBoundingClientRect())
  const options = [
    [r.left, r.bottom + 10],
    [r.left, r.top - h - 10],
    [r.right + 10, r.bottom - h],
    [r.right + 10, r.top],
    [r.left - w - 10, r.top],
    [r.right - w, r.bottom + 10],
    [r.right - w, r.top - h - 10],
    ...obstacles
      .flatMap((b) => [
        [r.left, b.top - h - 8],
        [r.right - w, b.top - h - 8],
        [r.left, b.bottom + 8],
        [r.right - w, b.bottom + 8],
      ])
      .sort(
        (a, b) =>
          Math.abs(a[1] + h / 2 - r.top) - Math.abs(b[1] + h / 2 - r.top),
      ),
  ].map(([x, y]) => [
    Math.max(8, Math.min(innerWidth - w - 8, x)),
    Math.max(8, Math.min(innerHeight - h - 8, y)),
  ])
  const cost = ([x, y]) =>
    obstacles.reduce(
      (sum, b) =>
        sum +
        Math.max(0, Math.min(b.right + 6, x + w) - Math.max(b.left - 6, x)) *
          Math.max(0, Math.min(b.bottom + 6, y + h) - Math.max(b.top - 6, y)),
      0,
    )
  options.sort((a, b) => cost(a) - cost(b))
  popup(...options[0], cls)
}
function leaveCard() {
  if (!menu.classList.contains('peek')) return
  clearTimeout(hoverTimer)
  hoverTimer = setTimeout(() => {
    if (menu.classList.contains('peek') && !menu.matches(':hover')) hide()
  }, 260)
}
menu.addEventListener('mouseleave', leaveCard)
menu.addEventListener('mouseenter', () => clearTimeout(hoverTimer))
function reviewBadge(parent, key, field) {
  const items = audit?.items.filter((item) => item[field] === key)
  if (!items?.length) return
  const b = button(parent, '', show, 'audit-pin')
  b.setAttribute('aria-label', '审稿')
  b.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H9l-4 2.5zM5 6h6M5 9h3"/></svg>'
  b.onmouseenter = show
  b.onmouseleave = leaveCard
  function show() {
    if (!menu.hidden && !menu.classList.contains('peek')) return
    hide()
    for (const item of items) {
      const row = add(menu, 'div', 'opinion')
      add(row, 'strong', '', categories[item.type])
      button(row, '忽略', () => runAudit('DELETE', item.id))
      add(row, 'div', '', item.note)
    }
    if (audit.items.length > 1)
      button(menu, '清空', () => runAudit('DELETE'), 'clear-audit')
    near(b, 'peek audit-card')
  }
  return b
}
async function runAudit(method = 'POST', item) {
  if (
    io.unbound ||
    request ||
    editing ||
    auditing ||
    (!g.nodes.length && method === 'POST')
  )
    return
  const owner = name
  hide()
  auditing = true
  toolbar()
  try {
    await storage.drain()
    if (owner !== name || storage.pending) return
    const result =
      method === 'POST'
        ? await io.auditNote(owner)
        : item
          ? await io.dismissAudit(owner, item)
          : await io.clearAudit(owner)
    if (owner === name) {
      audit = result
      if (!editing && !request) render()
    }
  } catch {
    if (owner === name) {
      button(menu, '重试', () => runAudit(method, item))
      near(nav, '')
    }
  } finally {
    auditing = false
    toolbar()
  }
}
function bindWiki(el, target) {
  if (!/^[\p{L}\p{N}_ -]{1,100}$/u.test(target)) return
  el.dataset.target = target
  const lookup = () => io.getNoteMeta(target).catch(() => null)
  el.onmouseenter = async () => {
    if (
      request ||
      editing ||
      (!menu.hidden && !menu.classList.contains('peek'))
    )
      return
    const data = await lookup()
    if (
      !el.isConnected ||
      !el.matches(':hover') ||
      (!menu.hidden && !menu.classList.contains('peek'))
    )
      return
    el.classList.toggle('missing', !data)
    if (!data) {
      if (menu.classList.contains('peek')) hide()
      return
    }
    hide()
    add(menu, 'strong', '', data.title)
    for (const [key, value] of Object.entries(data.attrs)) {
      if (key === 'title') continue
      const row = add(menu, 'div', 'property')
      add(row, 'span', '', key)
      add(
        row,
        'span',
        '',
        typeof value === 'object' ? JSON.stringify(value) : String(value),
      )
    }
    if (data.excerpt) add(menu, 'p', '', data.excerpt)
    near(el, 'peek reference')
  }
  el.onmouseleave = leaveCard
  el.navigate = async () => {
    if (request || editing) return
    const data = await lookup()
    if (!el.isConnected || request || editing) return
    if (data) {
      hide()
      await openNote(target)
    } else if (mirror.contains(el)) {
      raw.focus()
      raw.setSelectionRange(+el.dataset.start, +el.dataset.start)
    }
  }
  if (!mirror.contains(el)) el.onclick = () => el.navigate()
}
function tool(label, title, d, fn) {
  const b = button(nav, label, fn, 'tool')
  b.title = title
  b.insertAdjacentHTML(
    'afterbegin',
    '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="' +
      d +
      '"/></svg>',
  )
  return b
}
function toolbar() {
  nav.replaceChildren()
  nav.className = step ? 'preview' : ''
  if (unsaved || retryUploads.length)
    button(nav, '未保存', () => {
      if (unsaved) save()
      for (const args of retryUploads.splice(0)) attach(...args)
      toolbar()
    })
  if (isQoc() && analysis) return qToolbar()
  if (step) return steps()
  if (failed) {
    add(nav, 'span', '', '拆图失败')
    button(nav, '重试', () => advance(1))
    button(nav, '放弃', discard)
    return
  } else
    button(nav, busy ? '拆图中' : '拆图', () => split(), busy ? 'busy' : '')
  if (g.nodes.length && !io.unbound) {
    const control = button(
      nav,
      '审稿',
      () => runAudit(),
      'audit-action' +
        (auditing ? ' busy' : '') +
        (audit?.engine.mode === 'fallback' ? ' degraded' : ''),
    )
    control.disabled = auditing
  }
  const create = button(nav, '+', () => newNode(), 'create')
  create.title = '新建节点 (N)'
  create.setAttribute('aria-label', '新建节点')
  const select = tool(
    '框选',
    '框选 (Shift+拖)',
    'M6 2H2V6 M10 2H14V6 M2 10V14H6 M10 14H14V10',
    () => {
      raw.blur()
      selecting = !selecting
      toolbar()
    },
  )
  select.setAttribute('aria-pressed', String(selecting))
  main.classList.toggle('selecting', selecting)
  const pair = add(nav, 'div', 'arrange')
  const run = button(pair, '重排', () => tidy())
  run.title = '自动重排'
  const down = direction() === 'TB'
  const toggle = button(pair, down ? '↓' : '→', () => tidy(down ? 'LR' : 'TB'))
  toggle.title = down ? '切换为从左到右' : '切换为从上到下'
  toggle.setAttribute('aria-label', toggle.title)
  run.disabled = toggle.disabled = arranging || !g.nodes.length
  button(nav, '大纲', toggleOutline)
  button(nav, exported ? '已导出' : '导出', download)
  button(
    nav,
    Math.round(z * 100) + '%',
    () => {
      x = y = 0
      z = 1
      storage.defer()
      render()
    },
    'num',
  )
}
let step = 0,
  segments = [],
  statements = [],
  retryStep,
  anchorId,
  initialView
const review = $('#review')
const activeRows = () =>
  step === 1 ? segments : step === 2 ? statements : preview?.nodes || []
function retoken(row) {
  row.tokens = annotate(row.text, request.raw, row.source)
  const quote = request.raw.slice(row.source.start, row.source.end)
  row.rate = measure(
    [{ tokens: row.tokens, source: { start: 0, end: quote.length } }],
    quote,
  ).rate
  return row
}
function rowText(row, field) {
  field.replaceChildren()
  if (step === 1) {
    field.textContent = row.text
    return
  }
  for (const t of row.tokens)
    add(field, 'span', t.fromSource ? '' : 'ai', t.text)
}
function splitRow(index, at) {
  const row = segments[index]
  if (/^[\uDC00-\uDFFF]/.test(row.text[at])) at++
  if (!row.text.slice(0, at).trim() || !row.text.slice(at).trim()) return
  const { start, end } = row.source
  const chars = Array.from(row.text.slice(0, at))
  const token = row.tokens.slice(chars.length).find((t) => t.fromSource)
  const original = request.raw.slice(start, end)
  const cut =
    token?.offset != null
      ? Array.from(original).slice(0, token.offset).join('').length
      : at
  let middle = Math.min(end - 1, start + Math.max(1, cut))
  if (/^[\uDC00-\uDFFF]/.test(request.raw[middle])) middle--
  if (middle <= start) return
  segments.splice(
    index,
    1,
    retoken({
      ...row,
      text: row.text.slice(0, at),
      source: { start, end: middle },
    }),
    retoken({
      ...row,
      id: id(),
      text: row.text.slice(at),
      source: { start: middle, end },
    }),
  )
  renderReview(index + 1)
}
function mergeRow(i) {
  if (!i) return
  const a = segments[i - 1],
    b = segments[i]
  a.text += request.raw.slice(a.source.end, b.source.start) + b.text
  a.source.end = b.source.end
  a.skip = false
  retoken(a)
  segments.splice(i, 1)
  renderReview(i - 1)
}
function caretIn(field) {
  const selection = getSelection()
  if (!selection.rangeCount || !field.contains(selection.focusNode)) return null
  const range = document.createRange()
  range.selectNodeContents(field)
  range.setEnd(selection.focusNode, selection.focusOffset)
  return range.toString().length
}
function renderReview(focusIndex) {
  review.hidden = !step || step === 3
  main.classList.toggle('reviewing', !review.hidden)
  review.replaceChildren()
  if (review.hidden) return
  activeRows().forEach((row, i) => {
    const card = add(review, 'div', 'review-row')
    card.dataset.id = row.id
    const field = add(card, 'div', 'sentence')
    field.contentEditable = busy ? 'false' : 'plaintext-only'
    field.spellcheck = false
    const actions = add(card, 'div', 'actions')
    let restore
    function update() {
      card.classList.toggle('skip', !!row.skip)
      card.classList.toggle('low', step === 2 && row.rate < 90)
      if (restore) restore.hidden = row.text === row.originalText
    }
    function toggle() {
      row.skip = !row.skip
      update()
      toolbar()
      paint()
    }
    if (step === 1) {
      button(actions, '拆分', () =>
        splitRow(i, caretIn(field) ?? Math.ceil(row.text.length / 2)),
      )
      if (i) button(actions, '合并', () => mergeRow(i))
    } else
      restore = button(actions, '还原', () => {
        row.text = row.originalText
        retoken(row)
        rowText(row, field)
        update()
        toolbar()
        paint()
      })
    button(actions, '×', toggle)
    rowText(row, field)
    update()
    field.oninput = () => {
      if (composing) return
      row.text = field.innerText.replace(/\n+$/, '')
      retoken(row)
      update()
      toolbar()
      paint(row.source)
    }
    field.onblur = () => {
      if (!composing && field.isConnected) rowText(row, field)
    }
    field.onkeydown = (e) => {
      if (ime(e) || e.key === 'Escape') return
      e.stopPropagation()
      if (e.key === 'Enter') {
        e.preventDefault()
        if (step === 1) splitRow(i, caretIn(field))
        else field.blur()
      } else if (
        step === 1 &&
        i &&
        e.key === 'Backspace' &&
        getSelection().isCollapsed &&
        caretIn(field) === 0
      ) {
        e.preventDefault()
        mergeRow(i)
      } else if (e.key === 'Delete' && getSelection().isCollapsed) {
        e.preventDefault()
        toggle()
      }
    }
    card.onmouseenter = () => {
      if (!request.detached) reveal(row)
    }
    card.onmouseleave = () => paint()
  })
  if (focusIndex != null)
    review.children[focusIndex]?.querySelector('.sentence').focus()
  toolbar()
  paint()
}
function showStep(next) {
  if (io.embedded && innerWidth < 720) toggleDrawer(true, false)
  step = next
  reset()
  render()
  review.scrollTop = 0
}
function back() {
  if (busy) return
  failed = false
  if (step === 3) {
    for (const node of preview.nodes) {
      const row = statements.find((n) => n.id === node.id)
      Object.assign(row, { text: node.text, kind: node.kind, skip: node.skip })
      retoken(row)
    }
  }
  preview = null
  showStep(step - 1)
}
function steps() {
  const engine = request.engines[step]
  if (engine?.mode === 'fallback') {
    const degraded = !engine.warnings.includes('offline_only')
    add(nav, 'span', 'offline num' + (degraded ? ' degraded' : ''), '离线')
  }
  add(
    nav,
    'span',
    'num step',
    step + '/3 ' + ['', '分句', '润色', '连线'][step],
  )
  const rows = activeRows()
  const low = rows.some((n) => !n.skip && n.rate < 90)
  const rate = measure(rows, request.raw, request.start, request.end).rate
  const warn = rate < 90 || low
  if (step > 1)
    add(nav, 'span', 'num' + (warn ? ' warn' : ''), '保留 ' + rate + '%')
  if (busy) button(nav, '拆图中', () => {}, 'busy')
  else {
    if (step > 1) button(nav, '上一步', back)
    if (failed) {
      add(nav, 'span', '', '拆图失败')
      button(nav, '重试', () => advance(retryStep))
    } else {
      const next = button(
        nav,
        step === 3 ? '采纳' : '下一步',
        () => (step === 3 ? accept() : advance(step + 1)),
        step > 1 && warn ? 'warn' : '',
      )
      next.disabled = !rows.some((n) => !n.skip && n.text.trim())
    }
  }
  button(nav, '放弃', discard)
}
function split() {
  if (composing || busy || step || editing) return
  const range = selectionRange()
  const n = document.activeElement !== raw && !range ? first() : null
  const source = range || n?.source
  const detached = !!n && !source
  const text = detached ? n.text : g.raw
  const start = source?.start ?? 0,
    end = source?.end ?? text.length
  if (!text.slice(start, end).trim()) return
  anchorId = n?.id
  initialView = { x, y, z, closed: drawer.hidden }
  request = { raw: text, start, end, fine: !!n, detached, engines: {} }
  clearFocus()
  extract.hidden = true
  reset()
  advance(1)
}
async function advance(next) {
  if (busy) return
  const ticket = ++version
  retryStep = next
  busy = true
  failed = false
  toolbar()
  review.inert = true
  try {
    let data
    if (next === 1) {
      const { start, end, fine } = request
      data = await io.splitSegment({
        raw: request.raw,
        start,
        end,
        fine,
      })
      if (ticket !== version) return
      // Older servers return a single graph. Keep review editable at all three steps.
      if (!data.segments && data.nodes) {
        request.legacy = data
        data.segments = data.nodes.map(({ id, source }) => ({
          id,
          ...source,
          text: request.raw.slice(source.start, source.end),
        }))
      }
      if (!data.segments.length) throw Error('empty')
      segments = data.segments.map(({ id, text, start, end }) =>
        retoken({ id, text, source: { start, end } }),
      )
      raw.readOnly = true
      raw.blur()
      getSelection().removeAllRanges()
    } else if (next === 2) {
      const rows = segments.filter((n) => !n.skip && n.text.trim())
      // Edited sentences have their own temporary offsets. Restore real spans by id.
      let draft = '',
        cursor = 0
      const input = rows.map(({ id, text, source }) => {
        draft += request.raw.slice(cursor, source.start)
        cursor = source.end
        const start = draft.length
        draft += text
        const end = draft.length
        return { id, text, start, end }
      })
      draft += request.raw.slice(cursor)
      data = request.legacy
        ? {
            engine: request.legacy.engine,
            statements: rows.map(({ id, text }) => {
              const old = request.legacy.nodes.find((n) => n.id === id)
              return {
                id,
                originalText: text,
                kind: old?.kind ?? 'statement',
                text:
                  old &&
                  text === request.raw.slice(old.source.start, old.source.end)
                    ? old.text
                    : text,
              }
            }),
          }
        : await io.splitPolish({ raw: draft, segments: input })
      if (ticket !== version) return
      statements = data.statements.map((n) => {
        const source = rows.find((r) => r.id === n.id).source
        const previous = statements.find(
          (r) => r.id === n.id && r.originalText === n.originalText,
        )
        return retoken({ ...(previous ?? n), source })
      })
    } else {
      const rerun = step === 3
      const rows = rerun
        ? preview.nodes
        : statements.filter((n) => !n.skip && n.text.trim())
      data = request.legacy
        ? {
            engine: request.legacy.engine,
            edges: request.legacy.edges.filter(
              (e) =>
                rows.some((n) => n.id === e.from) &&
                rows.some((n) => n.id === e.to),
            ),
          }
        : await io.splitLink({
            raw: request.raw,
            statements: rows.map(({ id, text, source }) => ({
              id,
              text,
              originalText: request.raw.slice(source.start, source.end),
            })),
            existingNodes: g.nodes.map(({ id, text }) => ({ id, text })),
            existingEdges: g.edges,
          })
      if (ticket !== version) return
      const edges = data.edges.map((e) => ({ ...e, ghost: true }))
      const ghosts = rerun
        ? rows
        : arrange(
            rows.map((n) => ({ ...n, ghost: true })),
            edges,
            anchorId,
          )
      preview = { nodes: ghosts, edges }
    }
    request.engines[next] = data.engine
    showStep(next)
    if (next === 3) follow(preview.nodes)
  } catch {
    if (ticket === version) failed = true
  } finally {
    if (ticket === version) {
      busy = false
      review.inert = false
      review
        .querySelectorAll('.sentence')
        .forEach((el) => (el.contentEditable = 'plaintext-only'))
      toolbar()
    }
  }
}
function discard() {
  if (initialView) {
    ;({ x, y, z } = initialView)
    toggleDrawer(initialView.closed, false)
  }
  cancel()
  reset()
  render()
  if (!composing && !drawer.hidden) raw.focus()
}
function accept() {
  if (!preview) return
  let incoming = preview.nodes.filter((n) => !n.skip)
  const kept = new Set(g.nodes.concat(incoming).map((n) => n.id))
  const edges = preview.edges.filter(
    (e) => !e.skip && kept.has(e.from) && kept.has(e.to),
  )
  for (const n of incoming) {
    delete n.originalText
    delete n.rate
    delete n.ghost
    delete n.skip
    if (request.detached) delete n.source
  }
  for (const e of edges) {
    delete e.confidence
    delete e.ghost
    delete e.skip
  }
  cancel()
  reset()
  toolbar()
  incoming = arrange(incoming, edges, anchorId)
  change(() => {
    g.nodes.push(...incoming)
    g.edges.push(...edges)
  })
  for (const n of incoming) els.get(n.id).classList.add('accepted')
}
function rememberView() {
  if (name && !request)
    io.view({
      ...qView(),
      arrangeDirection: direction(),
      zoom: z,
      pan: { x, y },
      drawerCollapsed: drawer.hidden,
    })
}
function transform() {
  rememberView()
  $('#dots').setAttribute(
    'patternTransform',
    'translate(' + x + ' ' + y + ') scale(' + z + ')',
  )
  $('#grid').style.opacity = z < 0.45 ? '0' : '1'
  world.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + z + ')'
  world.className = isQoc() ? '' : z < 0.4 ? 'tiny' : z < 0.7 ? 'compact' : ''
}
function render() {
  if (composing || editing) {
    pendingRender = true
    return
  }
  pendingRender = false
  transform()
  nodes.replaceChildren()
  els.clear()
  matrix.hidden = !isMatrix()
  world.hidden = isMatrix()
  matrix.replaceChildren()
  setupExtract()
  for (const b of modes.children)
    b.setAttribute('aria-pressed', String(b.dataset.mode === graphMode(g)))
  if (isQoc()) return renderQoc()
  effective = propagate(g)
  conflictFlags = conflicts(g, effective)
  for (const n of allNodes()) {
    const el = add(
      nodes,
      'div',
      'node ' +
        n.kind +
        (n.ghost ? ' ghost' : '') +
        (n.skip ? ' skip' : '') +
        (selected.has(n.id) ? ' selected' : ''),
    )
    els.set(n.id, el)
    el.dataset.id = n.id
    place(el, n)
    if (n.kind === 'negative')
      el.innerHTML =
        '<svg class="cut" width="14" height="14" aria-hidden="true">' +
        '<path d="M0.5 10L10 0.5" stroke-width="1"/>' +
        '<path d="M6.5 6.5L11 11M11 6.5L6.5 11" stroke="var(--neg)" stroke-width="1.35"/></svg>'
    if (
      n.kind === 'open' &&
      allEdges().some((e) => e.from === n.id || e.to === n.id)
    )
      el.classList.add('linked')
    const copy = add(el, 'div', 'copy')
    const alterations = []
    if (n.tokens?.map((t) => t.text).join('') === n.text) {
      let pos = 0
      for (const t of n.tokens) {
        if (!t.fromSource)
          alterations.push({ start: pos, end: pos + t.text.length, cls: 'ai' })
        pos += t.text.length
      }
    }
    inline(copy, n.text, 0, false, alterations)
    decorate(el, n)
    if (n.ghost) {
      el.onmouseenter = () => {
        if (!request.detached) reveal(n)
      }
      el.onmouseleave = () => paint()
    } else {
      for (const [l, t] of [
        [0, 50],
        [50, 0],
        [100, 50],
        [50, 100],
      ]) {
        const port = add(el, 'div', 'port' + (l === 100 ? ' right' : ''))
        port.style.left = l + '%'
        port.style.top = t + '%'
      }
    }
    const assets = g.assets.filter((a) => a.node === n.id)
    if (assets.length) {
      const rack = add(el, 'div', 'rack')
      if (z < 0.7) add(rack, 'span', 'count', assets.length)
      else {
        assets.slice(0, 4).forEach((a) => satellite(rack, a))
        if (assets.length > 4)
          button(
            rack,
            '+' + (assets.length - 4),
            (e) => {
              hide()
              assets.slice(4).forEach((a) => satellite(menu, a))
              popup(e.clientX, e.clientY)
            },
            'count',
          )
      }
    }
  }
  for (const a of g.assets) if (!a.node) satellite(nodes, a)
  redraw()
  toolbar()
  paint()
  renderReview()
  renderOutline()
}
function place(el, n) {
  el.style.left = n.x + 'px'
  el.style.top = n.y + 'px'
}
function redraw() {
  if (isQoc()) {
    if (!isMatrix()) drawQoc()
    return
  }
  draw(lines, els, allEdges(), chosen, g.view?.routes)
  chooseState()
  nodes.querySelectorAll(':scope > .audit-pin').forEach((el) => el.remove())
  const edges = new Map(g.edges.map((e) => [e.id, e]))
  for (const group of lines.querySelectorAll('.edge:not(.ghost)')) {
    const e = edges.get(group.dataset.id)
    if (conflictFlags.has(e.id)) group.dataset.conflict = 'true'
    if (supports(e)) group.dataset.effective = effective.get(e.from)
    if (step) continue
    const pin = reviewBadge(nodes, e.id, 'edgeId')
    if (pin) {
      const path = group.firstChild
      const p = path.getPointAtLength(path.getTotalLength() / 2)
      place(pin, { x: p.x - 11, y: p.y - 34 })
    }
  }
  if (focal) setFocus(getNode(focal), true)
}
function highlight() {
  els.forEach((el, k) => el.classList.toggle('selected', selected.has(k)))
  redraw()
}
function edit(n, fresh = false, automatic = false, anchor) {
  const el = els.get(n.id),
    copy = el.querySelector('.copy')
  editing = n
  copy.replaceChildren()
  const input = add(copy, 'textarea')
  input.placeholder = '一句话'
  input.value = n.text
  input.rows = 1
  input.focus()
  input.select()
  redraw()
  function finish(ok) {
    if (composing || editing !== n) return
    editing = null
    if (replacement) {
      applyReplacement()
      const updated = getNode(n.id)
      fresh = !updated
      n = updated || n
    }
    const text = input.value.trim()
    if (fresh && g.nodes.includes(n)) g.nodes.splice(g.nodes.indexOf(n), 1)
    if (ok && text) {
      if (!n.ghost) history()
      n.text = text
      n.skip = false
      if (n.source && (n.ghost || n.tokens))
        n.tokens = annotate(text, n.ghost ? request.raw : g.raw, n.source)
      else delete n.tokens
      if (fresh) g.nodes.push(automatic ? arrange([n], [], anchor)[0] : n)
      if (n.ghost) retoken(n)
      if (!n.ghost) save()
    }
    render()
  }
  input.onblur = () => finish(true)
  input.onkeydown = (e) => {
    if (ime(e)) return
    e.stopPropagation()
    if (formatKey(e, input)) return
    if (['Enter', 'Escape'].includes(e.key) && !e.shiftKey) {
      e.preventDefault()
      finish(e.key === 'Enter')
    }
  }
}
function track(move, done) {
  const up = (e) => {
    window.removeEventListener('pointermove', move)
    done(e)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up, { once: true })
}
divider.onpointerdown = (e) => {
  const was = drawer.hidden
  track(
    (p) => {
      toggleDrawer(false)
      drawer.style.width =
        Math.min(innerWidth - 240, p.clientX) - drawer.offsetLeft + 'px'
    },
    (p) => {
      if (Math.abs(e.clientX - p.clientX) < 3) toggleDrawer(!was)
    },
  )
}
const local = (e) => {
  const r = main.getBoundingClientRect()
  return [e.clientX - r.left, e.clientY - r.top]
}
const point = (e) => {
  const [a, b] = local(e)
  return [(a - x) / z, (b - y) / z]
}
main.onwheel = (e) => {
  if (isMatrix() || e.target.closest('nav')) return
  if (pan) {
    e.preventDefault()
    return
  }
  if (step === 1 || step === 2) return
  if (editing) return
  if (!request) storage.defer()
  e.preventDefault()
  const [a, b] = point(e),
    [u, v] = local(e)
  z = Math.max(0.2, Math.min(2, z * Math.exp(-e.deltaY * 0.0015)))
  x = u - a * z
  y = v - b * z
  render()
}
function target(e) {
  const el = document
    .elementFromPoint(e.clientX, e.clientY)
    ?.closest('.node:not(.ghost)')
  els.forEach((n) => n.classList.toggle('target', n === el))
  return el?.dataset.id
}
function connect(e, n) {
  const port = e.target.getBoundingClientRect()
  const [a, b] = point({
    clientX: port.x + port.width / 2,
    clientY: port.y + port.height / 2,
  })
  lines.insertAdjacentHTML(
    'beforeend',
    '<path stroke-linecap="round" stroke-linejoin="round" stroke="var(--focus)" fill="none" pointer-events="none"/>',
  )
  const line = lines.lastChild
  track(
    (p) => {
      const [u, v] = point(p)
      line.setAttribute(
        'd',
        'M' + a + ' ' + b + ' Q' + u + ' ' + b + ' ' + u + ' ' + v,
      )
      target(p)
    },
    (p) => {
      const to = target(p)
      line.remove()
      els.forEach((el) => el.classList.remove('target'))
      if (!to || to === n.id) return
      reset()
      edge = id()
      chosen.add(edge)
      change(() =>
        g.edges.push({ id: edge, from: n.id, to, type: types[lastType] }),
      )
      showRelations(p)
    },
  )
}
function showRelations(p) {
  const bounds = main.getBoundingClientRect()
  const obstacles = [...main.querySelectorAll('.node,.rack,nav,.audit-pin')]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width && r.height)
  // A free rectangle can slide up or left until it hits an obstacle or boundary.
  const limit = Math.min(80, bounds.width - 16, bounds.height - 54)
  for (const size of [128, 104, limit]) {
    if (size <= 0) continue
    const height = size + 38
    const minX = bounds.left + 8,
      minY = bounds.top + 8,
      maxX = bounds.right - size - 8,
      maxY = bounds.bottom - height - 8
    if (maxX < minX || maxY < minY) continue
    const xs = [minX, maxX, p.clientX - size / 2],
      ys = [minY, maxY, p.clientY - size / 2]
    for (const r of obstacles) {
      xs.push(r.right + 8, r.left - size - 8)
      ys.push(r.bottom + 8, r.top - height - 8)
    }
    let closest = Infinity,
      position
    for (const x of xs) {
      if (x < minX || x > maxX) continue
      const column = obstacles.filter(
        (r) => x < r.right + 8 && x + size + 8 > r.left,
      )
      for (const y of ys) {
        if (y < minY || y > maxY) continue
        const distance = Math.hypot(
          x + size / 2 - p.clientX,
          y + size / 2 - p.clientY,
        )
        if (
          distance >= closest ||
          column.some((r) => y < r.bottom + 8 && y + height + 8 > r.top)
        )
          continue
        closest = distance
        position = [x, y]
      }
    }
    if (!position && size === limit)
      position = [
        Math.max(minX, Math.min(maxX, p.clientX - size / 2)),
        Math.max(minY, Math.min(maxY, p.clientY - height / 2)),
      ]
    if (!position) continue
    menu.style.setProperty('--diameter', size + 'px')
    const ring = add(menu, 'div', 'ring')
    typeLabels.forEach((label, i) => {
      const btn = button(
        ring,
        '',
        () => setType(i),
        types[i] === getEdge()?.type ? 'active' : '',
      )
      btn.innerHTML = sample(i)
      const theta = (2 * Math.PI * i) / types.length
      btn.style.left = 50 + 32 * Math.sin(theta) + '%'
      btn.style.top = 50 - 32 * Math.cos(theta) + '%'
      btn.setAttribute('aria-label', label)
      btn.title = label
    })
    const row = add(menu, 'div', 'shapes')
    shapes.forEach((shape, i) => {
      const label = ['折线', '直线', '曲线'][i]
      const b = button(row, '', () => {
        hide()
        const targets = g.edges.filter(
          (e) => chosen.has(e.id) && (e.shape ?? 'elbow') !== shape,
        )
        if (targets.length)
          change(() => {
            for (const e of targets) {
              if (shape === 'elbow') delete e.shape
              else e.shape = shape
            }
          })
      })
      b.title = label
      b.setAttribute('aria-label', label)
      b.setAttribute(
        'aria-pressed',
        String((getEdge()?.shape ?? 'elbow') === shape),
      )
      const d = [
        'M2 14V10Q2 8 4 8H14Q16 8 16 6V2',
        'M2 14L16 2',
        'M2 14C2 2 16 14 16 2',
      ][i]
      b.innerHTML =
        '<svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="' +
        d +
        '"/></svg>'
    })
    popup(...position, 'radial')
    return
  }
}
function setType(i) {
  const e = getEdge()
  if (!e) return
  hide()
  lastType = i
  if (e.ghost) {
    e.type = types[i]
    e.skip = false
    redraw()
  } else if (e.type !== types[i]) change(() => (e.type = types[i]))
}
function flip() {
  const e = getEdge()
  if (!types.includes(e?.type) || symmetric(e?.type)) return
  if (e?.ghost) {
    ;[e.from, e.to] = [e.to, e.from]
    e.skip = false
    redraw()
    return
  }
  if (e && !e.ghost)
    change(() => {
      ;[e.from, e.to] = [e.to, e.from]
    })
}
function setKind(i) {
  if (first()?.ghost) {
    first().kind = kinds[i]
    first().skip = false
    render()
    return
  }
  if (selected.size)
    change(() => {
      for (const k of selected) getNode(k).kind = kinds[i]
    })
}
function remove() {
  if (!selected.size && !chosen.size && !asset) return
  if (getEdge()?.ghost) {
    getEdge().skip = true
    redraw()
    return
  }
  change(() => {
    g.nodes = g.nodes.filter((n) => !selected.has(n.id))
    g.edges = g.edges.filter(
      (e) => !chosen.has(e.id) && !selected.has(e.from) && !selected.has(e.to),
    )
    g.assets = g.assets.filter((a) => a.id !== asset && !selected.has(a.node))
    g.order = g.order.filter((k) => !selected.has(k))
    reset()
  })
}
let pan,
  suppressRight = false
function setSpace(active) {
  if (!active && pan?.spaceDrag) endPan()
  space = active
  main.classList.toggle('grab', active)
}
function startPan(e) {
  pan = {
    spaceDrag: space && e.button === 0,
    id: e.pointerId,
    button: e.button,
    target: e.target,
    ox: x,
    oy: y,
    startX: e.clientX,
    startY: e.clientY,
    moved: false,
  }
  main.setPointerCapture(e.pointerId)
  if (e.button === 2) suppressRight = true
}
function movePan(e) {
  if (!pan || pan.id !== e.pointerId) return
  const dx = e.clientX - pan.startX,
    dy = e.clientY - pan.startY
  if (!pan.moved) {
    if (Math.hypot(dx, dy) < 3) return
    pan.moved = true
    main.classList.remove('following')
    main.classList.add('panning')
    stateBar.hidden = true
    hide()
  }
  x = pan.ox + dx
  y = pan.oy + dy
  transform()
}
function endPan(e) {
  if (!pan || (e && e.pointerId !== pan.id)) return
  if (e?.type === 'pointerup') movePan(e)
  const last = pan
  pan = null
  if (main.hasPointerCapture(last.id)) main.releasePointerCapture(last.id)
  main.classList.remove('panning')
  if (last.moved) {
    chooseState()
    if (!request) storage.defer()
  } else if (e?.type === 'pointerup' && last.button === 2) {
    contextMenu(last.target, e.clientX, e.clientY)
  }
}
main.addEventListener('pointermove', movePan)
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
  main.addEventListener(event, endPan)
// Chromium dispatches contextmenu on press or release depending on the OS.
// Delay the app menu until release so a right drag never opens either menu.
document.addEventListener(
  'pointerdown',
  () => {
    suppressRight = false
  },
  true,
)
document.addEventListener(
  'contextmenu',
  (e) => {
    if (suppressRight && e.button === 2) e.preventDefault()
  },
  true,
)
main.onpointerdown = (e) => {
  if (isMatrix()) return
  if (
    composing ||
    pan ||
    e.button > 2 ||
    e.target.closest('nav,textarea,input,[contenteditable],#review,.state-bar')
  )
    return
  const blank = !e.target.closest('.node,.edge,.asset,button,.wiki')
  const explicit = space || e.button === 1 || e.button === 2
  if (!explicit && e.target.closest('button,.wiki')) return
  clearFocus()
  dismissSelection()
  if (request && !explicit && !e.target.closest('.ghost') && !blank) return
  e.preventDefault()
  if (editing) {
    document.activeElement.blur()
    if (!blank && !explicit) return
  }
  raw.blur()
  hide()
  if (explicit || (blank && !e.shiftKey && !selecting)) {
    if (blank && !explicit && (selected.size || chosen.size || asset)) {
      reset()
      highlight()
    }
    startPan(e)
    return
  }
  if (request && blank) return
  const dx = (p) => p.clientX - e.clientX,
    dy = (p) => p.clientY - e.clientY
  const a = e.target.closest('.asset')
  if (a && !e.shiftKey) return dragAsset(e, a)
  const el = e.target.closest('.node'),
    line = e.target.closest('.edge')
  const key = (el || line)?.dataset.id
  if (line?.classList.contains('ghost')) {
    reset()
    chosen.add(key)
    edge = key
    const o = getEdge()
    o.skip = !o.skip
    highlight()
    return
  }
  if (el?.classList.contains('ghost')) {
    const n = getNode(key)
    reset()
    selected.add(key)
    n.skip = !n.skip
    el.classList.toggle('skip', n.skip)
    toolbar()
    paint()
    return
  }
  if (blank || e.shiftKey) {
    const [a, b] = local(e),
      box = $('#box')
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
    const paths = new Map(
      [...lines.querySelectorAll('.edge')].map((g) => [
        g.dataset.id,
        g.querySelector('.halo'),
      ]),
    )
    function update(p) {
      if (box.hidden && Math.hypot(dx(p), dy(p)) < 5) return
      const l = Math.min(a, a + dx(p)),
        t = Math.min(b, b + dy(p)),
        w = Math.abs(dx(p)),
        h = Math.abs(dy(p))
      box.hidden = false
      place(box, { x: l, y: t })
      box.style.width = w + 'px'
      box.style.height = h + 'px'
      const rect = [(l - x) / z, (t - y) / z, (l + w - x) / z, (t + h - y) / z]
      ;({ nodes: selected, links: chosen } = marquee(
        boxes,
        isQoc() ? [] : g.edges,
        rect,
        (id, r) => pathHits(paths.get(id), r),
      ))
      edge = asset = null
      for (const [id, node] of els)
        node.classList.toggle('selected', selected.has(id))
      for (const [id, path] of paths)
        path.parentNode.classList.toggle('chosen', chosen.has(id))
      stateBar.hidden = true
    }
    track(update, (p) => {
      update(p)
      if (box.hidden) {
        if (!key) reset()
        else {
          const group = line ? chosen : selected
          if (group.has(key)) group.delete(key)
          else group.add(key)
          edge = line && group.has(key) ? key : null
          asset = null
        }
      }
      box.hidden = true
      highlight()
    })
    return
  }
  if (el && e.target.closest('.port'))
    return isQoc() ? linkCriterion(e, key) : connect(e, getNode(key))
  const group = line ? chosen : selected
  if (!group.has(key)) reset()
  group.add(key)
  edge = line ? key : null
  asset = null
  // Keep the original pointer target alive for native double-clicks.
  if (line) {
    for (const g of lines.querySelectorAll('.edge'))
      g.classList.toggle('chosen', chosen.has(g.dataset.id))
    for (const [id, node] of els)
      node.classList.toggle('selected', selected.has(id))
    chooseState()
  } else highlight()
  const movable = isQoc() ? Object.values(positions) : g.nodes
  const initial = new Map(
    movable.filter((n) => selected.has(n.id)).map((n) => [n.id, { ...n }]),
  )
  let moved = false
  function move(p, release = false) {
    if (!initial.size || (!moved && Math.hypot(dx(p), dy(p)) < 5)) return
    if (!moved) {
      history()
      for (const e of g.edges)
        if (initial.has(e.from) || initial.has(e.to))
          g.view?.routes?.delete(e.id)
    }
    moved = true
    main.classList.add('drag')
    translate(movable, initial, dx(p) / z, dy(p) / z, release)
    for (const id of initial.keys()) {
      const elem = els.get(id)
      const pos = isQoc() ? positions[id] : getNode(id)
      place(elem, pos)
      if (isQoc() && release) {
        g.view ??= {}
        g.view.qocNodes ??= {}
        g.view.qocNodes[id] = { x: pos.x, y: pos.y }
      }
      elem.classList.add('moving')
    }
    redraw()
  }
  track(move, (p) => {
    move(p, true)
    if (moved) {
      main.classList.remove('drag')
      render()
      save()
    } else if (line && Math.hypot(dx(p), dy(p)) < 5) {
      showRelations(p)
    }
  })
}
main.ondblclick = (e) => {
  if (isQoc() || composing || space || pan) return
  if (request && !e.target.closest('.node.ghost')) return
  if (e.target.closest('nav,.asset,textarea,button,.wiki') || editing) return
  const node = e.target.closest('.node')
  if (node) return edit(getNode(node.dataset.id))
  if (e.target.closest('.edge') || getEdge()) {
    const o = getEdge()
    if (!o || o.ghost) return
    hide()
    const input = add(menu, 'input')
    input.value = o.note || ''
    const commit = () => {
      const note = input.value
      hide()
      change(() => (o.note = note))
    }
    input.onkeydown = (p) => {
      if (ime(p)) return
      if (p.key === 'Enter') commit()
    }
    popup(e.clientX, e.clientY)
    input.focus()
    return
  }
  if (preview) return
  const [x, y] = point(e)
  newNode({ x, y })
}
main.oncontextmenu = (e) => {
  if (
    e.defaultPrevented ||
    e.target.closest('textarea,input,[contenteditable]')
  )
    return
  e.preventDefault()
  contextMenu(e.target, e.clientX, e.clientY)
}
function contextMenu(target, px, py) {
  if (isQoc()) return
  if (step) return
  const el = target.closest('.node,.edge,.asset')
  if (!el) {
    button(menu, '新建节点', () => newNode())
    popup(px, py)
    return
  }
  if (el.classList.contains('ghost')) return
  raw.blur()
  reset()
  const item = (label, fn) =>
    button(menu, label, () => {
      hide()
      fn()
    })
  if (el.classList.contains('node')) {
    selected.add(el.dataset.id)
    ;['陈述', '否定', '张力'].forEach((l, i) => item(l, () => setKind(i)))
    item('再拆', () => split())
    item('原文', () => reveal(first()))
  } else if (el.classList.contains('edge')) {
    edge = el.dataset.id
    chosen.add(edge)
    typeLabels.forEach((l, i) => item(l, () => setType(i)))
    if (types.includes(getEdge()?.type) && !symmetric(getEdge()?.type))
      item('翻转', flip)
  } else asset = el.dataset.id
  item('删除', remove)
  highlight()
  popup(px, py)
}
function satellite(parent, a) {
  const el = add(parent, 'div', 'asset ' + a.kind + (a.node ? '' : ' loose'))
  el.dataset.id = a.id
  if (!a.node) place(el, a)
  if (a.kind === 'text') add(el, 'span', '', a.text)
  else {
    const img = add(el, 'img')
    io.loadAsset(img, a.file)
    if (a.kind === 'sketch')
      el.insertAdjacentHTML(
        'beforeend',
        '<svg viewBox="0 0 32 32"><path d="M1 2L16 1L31 2L30 17L31 31L15 30L1 31L2 21Z"/></svg>',
      )
  }
  if (parent === menu) el.onclick = (e) => showAsset(a, e)
}
function showAsset(a, e) {
  reset()
  asset = a.id
  if (a.kind === 'text') add(menu, 'div', '', a.text)
  else {
    const img = add(menu, 'img')
    img.onload = () => {
      if (img.isConnected) popup(e.clientX, e.clientY)
    }
    io.loadAsset(img, a.file)
  }
  popup(e.clientX, e.clientY)
}
function dragAsset(e, el) {
  const a = g.assets.find((a) => a.id === el.dataset.id)
  let moved = false
  const r = el.getBoundingClientRect()
  track(
    (p) => {
      if (Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) < 4) return
      moved = true
      el.style.pointerEvents = 'none'
      el.style.transform =
        'translate(' +
        (p.clientX - e.clientX) / z +
        'px,' +
        (p.clientY - e.clientY) / z +
        'px)'
      target(p)
    },
    (p) => {
      if (!moved) return showAsset(a, p)
      const node = target(p),
        [u, v] = point(p)
      change(() =>
        Object.assign(a, {
          node,
          x: snap(u - (e.clientX - r.x) / z),
          y: snap(v - (e.clientY - r.y) / z),
        }),
      )
    },
  )
}
async function attach(data, kind, node, coords = [(80 - x) / z, (80 - y) / z]) {
  const a = { id: id(), kind, node, x: snap(coords[0]), y: snap(coords[1]) },
    owner = name
  uploads++
  try {
    if (typeof data === 'string') a.text = data
    else {
      const ext = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'image/gif': 'gif',
      }[data.type]
      if (!ext) return
      a.file = a.id + '.' + ext
      await io.putAsset(a.file, data)
    }
    if (owner === name) {
      if (a.node && !g.nodes.some((n) => n.id === a.node)) delete a.node
      change(() => g.assets.push(a))
    }
  } catch {
    retryUploads.push([data, kind, node, [...coords]])
    toolbar()
  } finally {
    uploads--
  }
}
main.ondragover = (e) => {
  e.preventDefault()
  target(e)
}
main.ondragleave = () => els.forEach((el) => el.classList.remove('target'))
main.ondrop = async (e) => {
  e.preventDefault()
  if (isQoc()) return
  const node = target(e),
    coords = point(e)
  els.forEach((el) => el.classList.remove('target'))
  for (const file of e.dataTransfer.files) {
    if (file.type.startsWith('text/') || file.name.endsWith('.md'))
      await attach(await file.text(), 'text', node, coords)
    else
      await attach(
        file,
        /截图|screenshot/i.test(file.name) ? 'screen' : 'image',
        node,
        coords,
      )
    coords[0] += 80
  }
}
document.onpaste = (e) => {
  if (isQoc() || step) return
  if (e.target.matches('textarea,input') && !e.clipboardData.files.length)
    return
  e.preventDefault()
  const node = first()?.id
  if (e.clipboardData.files.length)
    for (const f of e.clipboardData.files) attach(f, 'screen', node)
  else attach(e.clipboardData.getData('text/plain'), 'text', node)
}
function sketch() {
  const n = first()
  if (!n) return
  hide()
  const c = add(menu, 'canvas')
  c.width = 400
  c.height = 280
  const ctx = c.getContext('2d')
  ctx.strokeStyle = getComputedStyle(main).color
  ctx.lineWidth = 2
  c.onpointerdown = (e) => {
    ctx.beginPath()
    ctx.moveTo(e.offsetX, e.offsetY)
    track(
      (p) => {
        const r = c.getBoundingClientRect()
        ctx.lineTo(p.clientX - r.left, p.clientY - r.top)
        ctx.stroke()
      },
      () => {},
    )
  }
  button(menu, '采纳', () => {
    c.toBlob((blob) => attach(blob, 'sketch', n.id))
    hide()
  })
  const r = els.get(n.id).getBoundingClientRect()
  popup(r.right + 8, r.top)
}
function toggleOutline() {
  panel.hidden = !panel.hidden
  scope = selected.size ? new Set(selected) : null
  renderOutline()
}
function ordered() {
  return outline({
    ...g,
    nodes: g.nodes.filter((n) => !scope || panel.hidden || scope.has(n.id)),
  })
}
let sourceMode = false
function toggleSource() {
  sourceMode = !sourceMode
  renderOutline()
}
function renderOutline() {
  panel.replaceChildren()
  if (panel.hidden) return
  const list = ordered()
  if (!isQoc() && !list.length) return
  const tools = add(panel, 'header')
  const toggle = button(
    tools,
    '',
    toggleSource,
    'source' + (sourceMode ? ' active' : ''),
  )
  toggle.setAttribute('aria-label', '源码')
  toggle.setAttribute('aria-pressed', String(sourceMode))
  toggle.innerHTML =
    '<svg width="18" height="16" viewBox="0 0 18 16" stroke="currentColor" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4L1 8L5 12M13 4L17 8L13 12M11 2L7 14"/></svg>'
  const copy = button(tools, '复制', async () => {
    try {
      await navigator.clipboard.writeText(markdown(g, list))
      copy.textContent = '已复制'
      setTimeout(() => (copy.textContent = '复制'), 1500)
    } catch {
      sourceMode = true
      renderOutline()
      const selection = getSelection()
      selection.selectAllChildren(panel.querySelector('pre'))
    }
  })
  if (isQoc()) {
    toggle.remove()
    add(panel, 'pre', '', markdown(g, list))
    return
  }
  if (sourceMode) {
    add(panel, 'pre', '', markdown(g, list))
    return
  }
  let prev
  for (const [index, n] of list.entries()) {
    if (prev && prev !== n.kind) add(panel, 'hr')
    prev = n.kind
    const chapter = !n.depth && list[index + 1]?.depth > 0
    const row = add(panel, 'div', 'row' + (chapter ? ' chapter' : ''))
    row.dataset.kind = n.kind
    row.style.marginLeft = Math.min(8, Math.max(0, n.depth - 1)) * 16 + 'px'
    inline(add(row, chapter ? 'h2' : 'span'), n.text)
    for (const a of g.assets.filter((a) => a.node === n.id)) {
      if (a.kind === 'text') inline(add(row, 'blockquote'), a.text)
      else
        add(add(row, 'div', 'attachment'), 'span', 'file', 'assets/' + a.file)
    }
    row.draggable = true
    row.ondragstart = (e) => e.dataTransfer.setData('text/plain', n.id)
    row.ondragover = (e) => e.preventDefault()
    row.ondrop = (e) => {
      e.preventDefault()
      const k = e.dataTransfer.getData('text/plain')
      if (getNode(k)?.kind !== n.kind) return
      const order = outline(g).map((o) => o.id)
      const i = order.indexOf(n.id)
      order.splice(order.indexOf(k), 1)
      order.splice(i, 0, k)
      change(() => (g.order = order))
      const el = els.get(k)
      el.classList.add('flash')
      setTimeout(() => el.classList.remove('flash'), 600)
    }
  }
}
async function download() {
  const result = await io.exportMarkdown(name, markdown(g, ordered()))
  if (result?.status === 'cancelled') return
  exported = true
  toolbar()
  setTimeout(() => {
    exported = false
    toolbar()
  }, 1500)
}
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!e.target.closest('.note-name'))
      document.querySelector('.note-name:focus')?.blur()
    if (!drawer.contains(e.target) && !extract.contains(e.target))
      dismissSelection()
    if (!menu.contains(e.target)) hide()
  },
  true,
)
document.onkeyup = (e) => {
  if (e.code === 'Space') setSpace(false)
}
window.onblur = () => {
  setSpace(false)
  endPan()
  suppressRight = false
}
document.addEventListener('focusin', (e) => {
  if (e.target.matches('input,textarea') || e.target.isContentEditable)
    setSpace(false)
})
document.onkeydown = (e) => {
  if (
    ime(e) ||
    editing ||
    (library.contains(e.target) &&
      !((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p'))
  )
    return
  const k = e.key.toLowerCase(),
    ctrl = e.ctrlKey || e.metaKey
  if (k === 'escape' && !menu.hidden && !menu.classList.contains('radial')) {
    hide()
    return
  }
  if (menu.contains(e.target) || e.target.matches('.note-name')) return
  if (e.code === 'Space') {
    if (
      e.target.matches('input,textarea') ||
      e.target.isContentEditable ||
      ctrl ||
      e.altKey
    )
      return
    e.preventDefault()
    setSpace(true)
    return
  }
  if (!isQoc() && ctrl && e.shiftKey && k === 'a' && !request) {
    e.preventDefault()
    runAudit()
    return
  }
  if (request && k === 'escape') {
    e.preventDefault()
    discard()
    return
  }
  if (step === 1 || step === 2) return
  if (
    !request &&
    ctrl &&
    e.shiftKey &&
    (e.code === 'Backslash' || k === '|' || k === '\\')
  ) {
    e.preventDefault()
    if (isQoc()) extractCard('Q')
    else makeNode()
    return
  }
  if (k === 'escape' && !extract.hidden) {
    dismissSelection()
    getSelection().removeAllRanges()
    raw.setSelectionRange(raw.selectionEnd, raw.selectionEnd)
    return
  }
  if (step === 3) {
    if (ctrl || busy) return

    if (k === 'enter' && !failed && preview.nodes.some((n) => !n.skip)) {
      e.preventDefault()
      accept()
    }
    if (k === 'r') advance(3)
    if (k === 'f') flip()
    if (/^[1-5]$/.test(k)) setType(+k - 1)
    if ('snt'.includes(k)) setKind('snt'.indexOf(k))
    return
  }
  if (ctrl && e.shiftKey && k === 'm' && !panel.hidden) {
    e.preventDefault()
    toggleSource()
    return
  }
  if (ctrl && ['enter', 'o', 'p', '\\', 'j'].includes(k)) {
    e.preventDefault()
    if (!isQoc() && k === 'enter' && !preview) split()
    if (k === 'o') toggleOutline()
    if (k === 'p') picker()
    if (k === '\\') toggleDrawer()
    if (k === 'j') reveal(first())
    return
  }
  if (e.target.matches('textarea,input') || e.target.isContentEditable || !name)
    return
  if (ctrl) {
    if (
      k === 'a' &&
      !request &&
      (e.target === document.body || main.contains(e.target))
    ) {
      e.preventDefault()
      reset()
      selected = new Set(allNodes().map((n) => n.id))
      chosen = new Set((isQoc() ? [] : g.edges).map((e) => e.id))
      highlight()
    }
    if (k === 'z') {
      e.preventDefault()
      e.shiftKey ? restore(redo, undo) : restore(undo, redo)
    }
    return
  }

  if (k === 'escape') {
    selecting = false
    reset()
    render()
  }
  if (k === 'delete' || k === 'backspace') {
    e.preventDefault()
    if (isQoc()) removeCards()
    else remove()
  }
  if (isQoc()) return
  if (k === 'n' && !selected.size && !e.repeat) return newNode()
  if ('snt'.includes(k)) setKind('snt'.indexOf(k))
  if (k === 'f') flip()
  if (k === 'd') sketch()
  if (/^[1-5]$/.test(k)) setType(+k - 1)
}

function qView() {
  const { qocView, qocNodes, otherCamera } = g.view ?? {}
  return { qocView, qocNodes, otherCamera }
}
const isQoc = () => graphMode(g) === 'qoc'
const isMatrix = () => isQoc() && g.view?.qocView === 'matrix'
const matrix = add(main, 'div', 'matrix')
matrix.hidden = true
let modes,
  analysis,
  positions = {},
  showGaps = false,
  filter = '全部',
  baseline,
  hoverOption
const groups = { Q: 'questions', O: 'options', C: 'criteria' }
const labelsQoc = { Q: '问题', O: '方案', C: '标准' }
const ratings = {
  pass: '+ 满足',
  warn: '~ 部分',
  fail: '- 不满足',
  '': '? 待测',
}
function setupModes(bar) {
  modes = add(bar, 'div', 'segments modes')
  hostTitle.after(modes)
  for (const [mode, label] of [
    ['causal', '因果图'],
    ['qoc', 'QOC'],
  ]) {
    const b = button(modes, label, () => {
      if (!name || composing || request || arranging || graphMode(g) === mode)
        return
      document.activeElement.blur()
      history({ x, y, z })
      reset()
      clearFocus()
      scope = null
      selecting = false
      g.view ??= {}
      const camera = g.view.otherCamera
      g.view.otherCamera = { x, y, z }
      g.mode = mode
      if (isQoc()) g.qoc ??= emptyQoc()
      ;({ x, y, z } = camera ?? {
        x: 32,
        y: 48,
        z: Math.min(1, Math.max(0.4, (main.clientWidth - 64) / 888)),
      })
      render()
      save()
    })
    b.dataset.mode = mode
  }
}
function qToolbar() {
  const views = add(nav, 'div', 'segments')
  for (const [view, label] of [
    ['graph', '三列图'],
    ['matrix', '矩阵'],
  ]) {
    const b = button(views, label, () => {
      if (composing) return
      document.activeElement.blur()
      reset()
      ;(g.view ??= {}).qocView = view
      render()
      save()
    })
    b.setAttribute(
      'aria-pressed',
      String(view === (g.view?.qocView ?? 'graph')),
    )
  }
  for (const k of Object.keys(groups)) {
    const b = button(nav, '+ ' + (isMatrix() ? labelsQoc[k] : k), () =>
      createCard(k),
    )
    b.title = '新建' + labelsQoc[k]
  }
  if (!isMatrix()) {
    const gaps = button(nav, '? 待测 ' + analysis.total, () => {
      showGaps = !showGaps
      redraw()
      toolbar()
    })
    gaps.setAttribute('aria-pressed', String(showGaps))
    button(nav, '框选', () => {
      selecting = !selecting
      toolbar()
    }).setAttribute('aria-pressed', String(selecting))
    button(nav, '重排', () => {
      history({ x, y, z })
      delete (g.view ??= {}).qocNodes
      reset()
      render()
      fitCards()
      save()
    })
    button(
      nav,
      Math.round(z * 100) + '%',
      () => {
        fitCards()
        storage.defer()
      },
      'num',
    )
  }
  main.classList.toggle('selecting', selecting && !isMatrix())
  button(nav, '大纲', toggleOutline)
  button(nav, exported ? '已导出' : '导出', download)
}
function fitCards() {
  const list = Object.values(positions)
  if (!list.length) return
  const left = Math.min(...list.map((p) => p.x)),
    top = Math.min(...list.map((p) => p.y))
  const w = Math.max(...list.map((p) => p.x + els.get(p.id).offsetWidth)) - left
  const h = Math.max(...list.map((p) => p.y + els.get(p.id).offsetHeight)) - top
  z = Math.max(
    0.2,
    Math.min(1, (main.clientWidth - 48) / w, (main.clientHeight - 116) / h),
  )
  x = (main.clientWidth - w * z) / 2 - left * z
  y = (main.clientHeight - 64 - h * z) / 2 - top * z
  transform()
  toolbar()
}
function createCard(k, questionId, source) {
  if (composing) return
  document.activeElement.blur()
  const d = g.qoc
  const item = { id: id(), text: '' }
  if (source)
    Object.assign(item, { source, text: g.raw.slice(source.start, source.end) })
  if (k === 'Q') item.scenarios = []
  if (k === 'C') Object.assign(item, { code: nextCode(d), weight: 'must' })
  if (k === 'O') {
    const q = d.questions.find((q) => selected.has(q.id))
    const o = d.options.find((o) => selected.has(o.id))
    questionId ??= q?.id ?? o?.questionId ?? d.questions.at(-1)?.id
    Object.assign(item, { status: 'active', questionId })
  }
  reset()
  filter = '全部'
  selected.add(item.id)
  change(() => {
    if (k === 'O' && !item.questionId) {
      item.questionId = id()
      d.questions.push({ id: item.questionId, text: '', scenarios: [] })
    }
    d[groups[k]].push(item)
  })
  const el = els.get(item.id)
  if (isMatrix()) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  else follow([positions[item.id]], true)
  if (!source) editField(el.querySelector('.q-text'), item)
}
function extractCard(k) {
  const source = selectionRange()
  if (!source) return
  dismissSelection()
  getSelection().removeAllRanges()
  createCard(k, undefined, source)
}
function removeCards() {
  if (!selected.size) return
  change(() => {
    const d = g.qoc
    d.questions = d.questions.filter((q) => !selected.has(q.id))
    for (const q of d.questions) if (selected.has(q.parentId)) delete q.parentId
    for (const o of d.options)
      if (selected.has(o.questionId)) selected.add(o.id)
    d.options = d.options.filter((o) => !selected.has(o.id))
    d.criteria = d.criteria.filter((c) => !selected.has(c.id))
    d.assessments = d.assessments.filter(
      (a) => !selected.has(a.optionId) && !selected.has(a.criterionId),
    )
    for (const key of selected) delete g.view?.qocNodes?.[key]
    reset()
  })
}
function editField(el, item, key = 'text') {
  if (composing || editing || !el.isConnected) return
  editing = item
  el.replaceChildren()
  const input = add(el, 'textarea')
  input.rows = 1
  input.placeholder = el.dataset.placeholder
  input.value = item[key] ?? ''
  input.focus()
  input.select()
  function finish(ok) {
    if (composing || editing !== item) return
    editing = null
    const value = input.value.trim()
    if (replacement) {
      applyReplacement()
      const rows = cards(g.qoc ?? emptyQoc())
      const updated = rows
        .concat(rows.flatMap((q) => q.scenarios ?? []))
        .find((n) => n.id === item.id)
      if (!updated) return
      item = updated
    }
    if (ok && value !== (item[key] ?? '')) change(() => (item[key] = value))
    else render()
  }
  input.onblur = () => finish(true)
  input.onkeydown = (e) => {
    if (ime(e)) return
    if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault()
      e.stopPropagation()
      finish(e.key === 'Enter')
    } else formatKey(e, input)
  }
}
function field(parent, item, placeholder, key = 'text') {
  const el = add(parent, 'div', 'q-text')
  el.dataset.placeholder = placeholder
  if (item[key]) inline(el, item[key])
  el.tabIndex = 0
  el.title = '点击编辑'
  el.onclick = (e) => {
    if (!e.target.closest('a,.wiki,textarea') && !e.shiftKey && !space)
      editField(el, item, key)
  }
  el.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target === el) editField(el, item, key)
  }
  return el
}
function cycle(parent, item, key, values) {
  const keys = Object.keys(values)
  return button(
    parent,
    values[item[key]],
    () =>
      change(
        () => (item[key] = keys[(keys.indexOf(item[key]) + 1) % keys.length]),
      ),
    'cycle ' + (item[key] === 'active' ? '' : item[key]),
  )
}
function assessment(e, o, c) {
  if (composing) return
  if (editing) document.activeElement.blur()
  hide()
  const a = analysis.cells.get(pair(o.id, c.id))
  const header = add(
    menu,
    'div',
    'assess-title',
    o.text + ' · ' + c.code + ' ' + c.text,
  )
  header.title = o.text
  const input = add(menu, 'input', 'evidence')
  input.placeholder = '证据'
  input.value = a?.evidence ?? ''
  function commit(status) {
    if (composing) return
    hide()
    change(() => assess(g.qoc, o.id, c.id, status, input.value.trim()))
  }
  const row = add(menu, 'div', 'ratings')
  for (const [status, label] of Object.entries(ratings)) {
    const b = button(row, label, () => commit(status), status || 'missing')
    b.setAttribute('aria-pressed', String((a?.status ?? '') === status))
  }
  input.onkeydown = (p) => {
    if (!ime(p) && p.key === 'Enter' && a) commit(a.status)
  }
  popup(e.clientX, e.clientY, 'assess')
  input.focus()
}
function renderCard(item, k, index) {
  const d = g.qoc
  const el = add(nodes, 'div', 'node q-card ' + k)
  el.dataset.id = item.id
  els.set(item.id, el)
  el.classList.toggle('selected', selected.has(item.id))
  const head = add(el, 'div', 'q-head')
  add(head, 'b', '', item.code ?? k + (index + 1))
  if (k === 'Q') {
    const { done, total } = analysis.progress.get(item.id)
    if (total) add(head, 'span', '', '验收 ' + done + '/' + total)
  } else {
    if (k === 'C') {
      const { tested, total } = analysis.coverage.get(item.id)
      head.title = '已评估 ' + tested + '/' + total
    }
    cycle(
      head,
      item,
      k === 'O' ? 'status' : 'weight',
      k === 'O' ? states : weights,
    )
    const port = add(el, 'div', 'port')
    port.style.left = k === 'O' ? '100%' : '0'
    port.style.top = '50%'
  }
  field(el, item, labelsQoc[k])
  if (k === 'Q') {
    for (const s of item.scenarios) {
      const row = add(el, 'div', 'scenario')
      cycle(row, s, 'status', { pending: '○', pass: '●', fail: '×' }).title = {
        pending: '待测',
        pass: '通过',
        fail: '失败',
      }[s.status]
      field(row, s, '验收场景')
      button(
        row,
        '×',
        () => change(() => item.scenarios.splice(item.scenarios.indexOf(s), 1)),
        'remove-scenario',
      ).title = '删除场景'
    }
    const actions = add(el, 'div', 'q-actions')
    button(actions, '+ 场景', () => {
      const s = { id: id(), text: '', status: 'pending' }
      change(() => item.scenarios.push(s))
      editField(
        els.get(item.id).querySelectorAll('.scenario .q-text')[
          item.scenarios.length - 1
        ],
        s,
      )
    })
    button(actions, '+ 方案', () => createCard('O', item.id))
  } else if (k === 'O') {
    el.onmouseenter = () => {
      hoverOption = item.id
      redraw()
    }
    el.onmouseleave = () => {
      setTimeout(() => {
        if (
          hoverOption === item.id &&
          !el.matches(':hover') &&
          !lines.querySelector('.wire:hover')
        ) {
          hoverOption = null
          if (el.isConnected) redraw()
        }
      }, 200)
    }
    field(el, item, '+ 备注', 'note').classList.add('q-note')
    const s = analysis.stats.get(item.id)
    if (s.untestedIds.length) {
      const gaps = add(el, 'div', 'gap-list', '? 待测 ')
      s.untestedIds.forEach((key, i) => {
        const c = d.criteria.find((c) => c.id === key)
        if (i) gaps.append(', ')
        button(gaps, c.code, (e) => assessment(e, item, c)).title = c.text
      })
    }
  }
}
function renderGraph() {
  const d = g.qoc
  for (const [k, key] of Object.entries(groups))
    d[key].forEach((item, i) => renderCard(item, k, i))
  const heights = new Map([...els].map(([key, el]) => [key, el.offsetHeight]))
  positions = layoutQoc(d, heights)
  for (const [key, el] of els) {
    const p = positions[key]
    Object.assign(p, g.view?.qocNodes?.[key], { id: key })
    place(el, p)
  }
  drawQoc()
}
function svg(parent, tag, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value)
  parent.append(el)
  return el
}
function drawQoc() {
  lines.replaceChildren()
  const d = g.qoc
  const ordered = d.options
    .slice()
    .sort((a, b) => positions[a.id].y - positions[b.id].y)
  function wire(from, to, status, slot = 0, count = 1) {
    const a = positions[from.id],
      b = positions[to.id]
    const start = a.x + els.get(from.id).offsetWidth,
      end = b.x
    const sy = a.y + (els.get(from.id).offsetHeight * (slot + 1)) / (count + 1)
    const row = ordered.indexOf(from)
    const ty =
      b.y +
      els.get(to.id).offsetHeight *
        (row < 0 ? 0.5 : (row + 1) / (ordered.length + 1))
    // Fan out both ends, giving every assessment a separate vertical lane.
    const lane = (slot * ordered.length + row + 0.5) / (count * ordered.length)
    const mid =
      row < 0
        ? start + (end - start) * (0.35 + (0.3 * (slot + 1)) / (count + 1))
        : start + 30 + (end - start - 42) * lane
    const path = rounded(
      [
        [start, sy],
        [mid, sy],
        [mid, ty],
        [end, ty],
      ],
      12,
    )
    const group = svg(lines, 'g', {
      class: 'wire ' + (status === null ? 'branch' : status || 'missing'),
    })
    svg(group, 'path', { d: path })
    if (status === null) return
    const aCell = analysis.cells.get(pair(from.id, to.id))
    svg(group, 'title', {}).textContent = [
      from.text,
      to.text,
      ratings[status],
      aCell?.evidence,
    ]
      .filter(Boolean)
      .join(' · ')
    svg(group, 'path', { d: path, class: 'hit' })
    const cx = start + 18
    svg(group, 'circle', { cx, cy: sy, r: 9 })
    svg(group, 'text', {
      x: cx,
      y: sy + 4,
      'text-anchor': 'middle',
    }).textContent = signs[status] ?? '?'
    group.onmouseleave = (e) => {
      if (hoverOption === from.id && !e.relatedTarget?.closest?.('.wire,.O')) {
        hoverOption = null
        drawQoc()
      }
    }
    group.onpointerdown = (e) => {
      e.stopPropagation()
      e.preventDefault()
      assessment(e, from, to)
    }
  }
  for (const q of d.questions) {
    const options = d.options
      .filter((o) => o.questionId === q.id)
      .sort((a, b) => positions[a.id].y - positions[b.id].y)
    options.forEach((o, i) => wire(q, o, null, i, options.length))
  }
  for (const o of d.options) {
    const ghost =
      o.status !== 'rejected' &&
      (showGaps || selected.has(o.id) || hoverOption === o.id)
    analysis.criteria.forEach((c, i) => {
      const a = analysis.cells.get(pair(o.id, c.id))
      if (a || ghost) wire(o, c, a?.status ?? '', i, analysis.criteria.length)
    })
  }
}
function linkCriterion(e, key) {
  const o = g.qoc.options.find((o) => o.id === key)
  if (!o) return
  const path = svg(lines, 'path', { class: 'draft-wire' })
  const [sx, sy] = point(e)
  track(
    (p) => {
      path.setAttribute('d', 'M' + [sx, sy] + ' L' + point(p))
      target(p)
    },
    (p) => {
      const key = target(p)
      const c = g.qoc.criteria.find((c) => c.id === key)
      els.forEach((el) => el.classList.remove('target'))
      path.remove()
      if (c) assessment(p, o, c)
    },
  )
}
function renderMatrix() {
  const { criteria, cells, stats } = analysis,
    d = g.qoc
  const tools = add(matrix, 'div', 'matrix-tools')
  for (const label of ['全部', '仅看待测', '隐藏已淘汰']) {
    button(tools, label, () => {
      filter = label
      render()
    }).setAttribute('aria-pressed', String(filter === label))
  }
  const base = d.options.find((o) => o.id === baseline)
  const table = add(matrix, 'table')
  const header = add(add(table, 'thead'), 'tr')
  add(header, 'th', '', '方案')
  for (const c of criteria) {
    const th = add(header, 'th')
    els.set(c.id, th)
    const head = add(th, 'div', 'q-head')
    add(head, 'b', '', c.code)
    cycle(head, c, 'weight', weights)
    field(th, c, '标准')
  }
  add(header, 'th', '', '汇总')
  for (const [i, q] of d.questions.entries()) {
    const body = add(table, 'tbody')
    const group = add(add(body, 'tr'), 'th', 'q-group')
    group.colSpan = criteria.length + 2
    els.set(q.id, group)
    const title = add(group, 'div', 'q-head')
    add(title, 'b', '', 'Q' + (i + 1))
    field(title, q, '问题')
    button(title, '+ 方案', () => createCard('O', q.id))
    for (const o of d.options) {
      const s = stats.get(o.id)
      if (
        o.questionId !== q.id ||
        (filter === '仅看待测' && !s.untestedIds.length) ||
        (filter === '隐藏已淘汰' && o.status === 'rejected')
      )
        continue
      const row = add(body, 'tr', base === o ? 'baseline' : '')
      els.set(o.id, row)
      const th = add(row, 'th')
      field(th, o, '方案')
      const actions = add(th, 'div', 'q-actions')
      cycle(actions, o, 'status', states)
      button(actions, base === o ? '基准' : '设为基准', () => {
        baseline = base === o ? null : o.id
        render()
      })
      for (const c of criteria) {
        const a = cells.get(pair(o.id, c.id))
        const td = add(
          row,
          'td',
          a?.status ?? (o.status === 'rejected' ? '' : 'missing'),
        )
        const cell = button(
          td,
          a ? ratings[a.status] : o.status === 'rejected' ? '—' : '? 待测',
          (e) => assessment(e, o, c),
          'cell',
        )
        if (a?.evidence) add(cell, 'small', '', a.evidence).title = a.evidence
        const other = base && base !== o && cells.get(pair(base.id, c.id))
        if (a && other) {
          const values = { pass: 1, warn: 0, fail: -1 }
          const delta = values[a.status] - values[other.status]
          add(
            cell,
            'small',
            '',
            delta > 0 ? '优于基准' : delta < 0 ? '低于基准' : '同基准',
          )
        }
      }
      const total = add(row, 'td', 'summary', summary(s))
      if (s.mustFailCount)
        add(total, 'div', 'fail', '硬约束失败 ' + s.mustFailCount)
    }
  }
  if (!d.questions.length) button(matrix, '+ 问题', () => createCard('Q'))
}
function renderQoc() {
  g.qoc ??= emptyQoc()
  analysis = analyze(g.qoc)
  hoverOption = null
  lines.replaceChildren()
  stateBar.hidden = true
  if (isMatrix()) renderMatrix()
  else renderGraph()
  if (focal) setFocus(getNode(focal), true)
  toolbar()
  paint()
  renderOutline()
}

const library = $('#library'),
  list = $('#library-list'),
  search = $('#library input'),
  statusLine = $('#library-status')
let libraryButton,
  entries = [],
  listing = 0
const icons = {
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  document: 'M5 2h9l5 5v15H5z M14 2v6h5 M9 12h6 M9 16h5',
  folder: 'M2 6V4h7l2 2h11v14H2z M2 10h20',
  edit: 'M4 16 16 4l4 4-12 12H4z M14 6l4 4',
  trash: 'M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
}
function icon(parent, key, label, fn) {
  const b = button(parent, '', fn, key)
  b.title = label
  b.setAttribute('aria-label', label)
  b.innerHTML = iconMarkup(key)
  return b
}
function iconMarkup(key) {
  return (
    '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    icons[key] +
    '"/></svg>'
  )
}
function updateLibraryTitle() {
  hostTitle.replaceChildren()
  if (!name) return
  const title = button(
    hostTitle,
    name + '.md',
    () => editName(hostTitle, name),
    'file-name',
  )
  title.title = io.editor ? '由编辑器管理' : '点击重命名'
  title.disabled = io.editor
}
async function flushNote() {
  if (composing) return false
  if (editing) document.activeElement.blur()
  await storage.drain()
  return !unsaved && !storage.pending && !uploads && !retryUploads.length
}
let operating = false
async function operate(fn) {
  if (operating || composing) return
  operating = true
  document.body.inert = true
  statusLine.textContent = ''
  try {
    if (!(await flushNote())) throw Error()
    await fn()
  } catch {
    statusLine.textContent = '操作失败，请检查名称、目录或保存状态'
  } finally {
    operating = false
    document.body.inert = false
  }
}
async function refreshLibrary() {
  const seq = ++listing
  const data = await io.listNotes()
  if (seq !== listing) return
  entries = data || []
  statusLine.textContent = data ? '' : '未设置笔记目录'
  drawList()
}
function editName(row, old) {
  if (composing) return
  document.querySelector('.note-name')?.blur()
  row.replaceChildren()
  const input = add(row, 'input', 'note-name')
  input.placeholder = '输入文件名，回车创建'
  input.value = old || nextName(entries)
  input.onblur = () => {
    if (input.disabled || composing) return
    if (row === hostTitle) updateLibraryTitle()
    else drawList()
  }
  input.focus()
  input.select()
  input.onkeydown = (e) => {
    if (ime(e)) return
    if (e.key === 'Escape') {
      input.blur()
      drawList()
    }
    if (e.key === 'Enter' && !input.disabled) {
      const value = input.value.trim().replace(/\.md$/i, '')
      if (!value || value === old) {
        input.blur()
        return drawList()
      }
      input.disabled = true
      operate(async () => {
        // An untouched first page in an empty vault has no files to move.
        const draft =
          old === name &&
          !g.raw &&
          !g.nodes.length &&
          !g.assets.length &&
          !g.qoc &&
          !(await io.getNoteMeta(old))
        const result =
          old && !draft
            ? await io.renameNote(old, value)
            : await io.createNote(value)
        search.value = ''
        if (old && old !== name) await refreshLibrary()
        else await openNote(result.name)
      }).finally(() => {
        input.disabled = false
        if (input.isConnected) {
          input.focus()
          if (row === hostTitle) {
            input.setCustomValidity('名称不可用')
            input.reportValidity()
            input.oninput = () => input.setCustomValidity('')
          }
        }
      })
    }
  }
}
function drawList() {
  if (
    list.contains(composing) ||
    list.querySelector('.note-name:focus:not(:disabled)')
  )
    return
  list.replaceChildren()
  const groups = new Map()
  for (const n of entries) {
    if (
      ![n.name, n.title, n.preview]
        .join(' ')
        .toLowerCase()
        .includes(search.value.toLowerCase())
    )
      continue
    if (!groups.has(n.folder)) groups.set(n.folder, [])
    groups.get(n.folder).push(n)
  }
  for (const [folder, items] of groups) {
    const group = folder ? add(list, 'div', 'note-group') : list
    if (folder) {
      const label = add(group, 'div', 'folder-label')
      label.innerHTML = iconMarkup('folder')
      add(label, 'span', '', folder)
    }
    for (const n of items) {
      const row = add(
        group,
        'div',
        'note-row' + (n.name === name ? ' current' : ''),
      )
      const open = button(
        row,
        n.name
          .split('/')
          .pop()
          .replace(/-[0-9a-f-]{36}$/, '') + '.md',
        () =>
          operate(async () => {
            await openNote(n.name)
            if (innerWidth < 960) setLibrary(false)
          }),
        'note-link',
      )
      open.insertAdjacentHTML('afterbegin', iconMarkup('document'))
      open.title = n.name + '.md\n' + n.preview
      if (io.editor && n.name === name) continue
      icon(row, 'edit', '重命名', () => editName(row, n.name))
      const trash = icon(row, 'trash', '移入回收站', () => {
        if (trash.textContent !== '删?') {
          trash.textContent = '删?'
          row.classList.add('confirm')
          setTimeout(() => {
            if (row.isConnected && row.contains(trash)) drawList()
          }, 4000)
          return
        }
        operate(async () => {
          const next = entries.find((item) => item.name !== n.name)?.name
          await io.deleteNote(n.name)
          if (name === n.name) {
            name = null
            if (next) await openNote(next)
            else
              await openNote(
                (await io.createNote(nextName(await io.listNotes()))).name,
              )
          } else await refreshLibrary()
        })
      })
    }
  }
}
function setLibrary(open) {
  library.hidden = !open
  if (isQoc() && !isMatrix() && els.size && innerWidth >= 960) fitCards()
  libraryButton.setAttribute('aria-expanded', String(open))
  if (io.host === 'orca') io.setLibraryOpen(open).catch(() => {})
  else
    try {
      localStorage.setItem('libraryOpen', String(open))
    } catch {}
  if (open) {
    hide()
    refreshLibrary().catch(() => {
      statusLine.textContent = '无法打开笔记库'
    })
  }
}
async function initLibrary() {
  const bar = $('.host-bar') || add(document.body, 'header', 'host-bar web-bar')
  libraryButton = icon(bar, 'folder', '展开/收起笔记库', () =>
    setLibrary(library.hidden),
  )
  bar.prepend(libraryButton)
  hostTitle = add(bar, 'div', 'file-slot')
  libraryButton.after(hostTitle)
  setupModes(bar)
  updateLibraryTitle()
  libraryButton.setAttribute('aria-expanded', 'false')
  search.insertAdjacentHTML('beforebegin', iconMarkup('search'))
  search.oninput = () => {
    if (!composing) drawList()
  }
  $('#new-note').onclick = () => {
    if (composing) return
    drawList()
    const row = add(list, 'div', 'note-row')
    list.prepend(row)
    list.scrollTop = 0
    editName(row)
  }
  const footer = $('#library-footer')
  if (io.pickVault) {
    const row = add(footer, 'div', 'vault-dir')
    add(row, 'span', '', io.dir)
    button(row, '换库', () =>
      operate(async () => {
        if (await io.pickVault()) location.reload()
      }),
    )
  }
  try {
    if (
      io.host === 'orca'
        ? await io.getLibraryOpen()
        : localStorage.getItem('libraryOpen') === 'true'
    )
      setLibrary(true)
  } catch {}
}
let hostTitle
async function start() {
  if (io.embedded) {
    document.body.classList.add('no-note')
    if (io.host === 'desktop') document.body.classList.add('desktop')
    const bar = add(document.body, 'header', 'host-bar')
    button(bar, '原文', () => {
      if (!panel.hidden) toggleOutline()
      toggleDrawer()
    })
    if (io.host === 'orca' && !io.editor)
      button(bar, '编辑器', async () => {
        if (!name) return
        await storage.drain()
        if (!storage.pending) await io.openInEditor(name)
      })
    io.onCommand(async (op, value) => {
      if (op === 'replace' && name) {
        replacement = value
        if (!composing && !editing) applyReplacement()
      }
      if (op === 'picker' && !composing) picker()
      if (op === 'sample' && !io.editor) openNote('sample')
      if (op === 'audit' && value === name) {
        audit = await io.currentAudit(name)
        render()
      }
    })
  }
  window.frictionDesktop?.onClose(async () => {
    const ok = !operating && (await flushNote())
    window.frictionDesktop.closed(ok)
  })
  const initial = await io.start()
  await initLibrary()
  if (initial) await openNote(initial)
  else if (library.hidden) setLibrary(true)
}
start().catch(() => {
  unsaved = true
  toolbar()
})
