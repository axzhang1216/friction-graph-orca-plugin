// IPC methods use one JSON payload, just like fg.* worker requests.
const frame = globalThis.orca?.plugin?.request ? globalThis.orca : null
const desktop = globalThis.frictionDesktop
export const host = frame ? 'orca' : desktop ? 'desktop' : 'http'
export const embedded = host !== 'http'
export const editor =
  !!frame?.document?.session &&
  globalThis.document?.body?.dataset.orca !== 'panel'
export const request = async (op, payload = {}) => {
  if (
    frame &&
    transport.vault &&
    !['getNote', 'listNotes', 'editorLoad', 'createFromTemplate'].includes(op)
  )
    payload = { ...payload, vault: transport.vault }
  if (frame)
    return frame.plugin.request('fg.' + op, payload, { timeoutMs: 120000 })
  if (desktop?.request) return desktop.request(op, payload)
  if (typeof desktop?.[op] === 'function') return desktop[op](payload)
  throw Error('Unsupported operation: ' + op)
}
async function http(path, method = 'GET', data, options = {}) {
  if (embedded || globalThis.document?.body?.dataset.orca)
    throw Error('HTTP unavailable')
  const { writer, revision, keepalive } = options
  const response = await fetch(path, {
    method,
    keepalive,
    headers: {
      'X-FG': '1',
      ...(writer
        ? { 'X-FG-Writer': writer, 'X-FG-Revision': String(revision) }
        : {}),
    },
    body: data instanceof Blob ? data : JSON.stringify(data),
  })
  if (!response.ok)
    throw Object.assign(Error(path), { status: response.status })
  if (writer) return {}
  return response.json()
}
const route = (name) => '/notes/' + encodeURIComponent(name)
export const listNotes = () =>
  embedded ? request('listNotes') : http('/notes')
export const getNote = (name) =>
  embedded ? request('getNote', { name }) : http(route(name))
export const saveNote = (name, g, options = {}) =>
  embedded
    ? request('saveNote', { name, g, ...options })
    : http(route(name), 'PUT', g, options)
export const createNote = (name) =>
  embedded ? request('createNote', { name }) : http('/notes', 'POST', { name })
export const renameNote = (name, newName) =>
  embedded
    ? request('renameNote', { name, newName })
    : http(route(name), 'PATCH', { newName })
export const deleteNote = (name) =>
  embedded ? request('deleteNote', { name }) : http(route(name), 'DELETE')
export const getNoteMeta = (name) =>
  embedded ? request('getNoteMeta', { name }) : http(route(name) + '/meta')
export const createFromTemplate = (index) =>
  embedded
    ? request('createFromTemplate', { index })
    : http('/templates/' + index, 'POST')
export const splitLegacy = (data) =>
  embedded ? request('splitLegacy', data) : http('/split', 'POST', data)
export async function splitSegment(data) {
  if (embedded) return request('splitSegment', data)
  try {
    return await http('/split/segment', 'POST', data)
  } catch (e) {
    if ([404, 405].includes(e.status)) return splitLegacy(data)
    throw e
  }
}
export const splitPolish = (data) =>
  embedded ? request('splitPolish', data) : http('/split/polish', 'POST', data)
export const splitLink = (data) =>
  embedded ? request('splitLink', data) : http('/split/link', 'POST', data)
export const auditNote = (name) =>
  embedded
    ? request('auditNote', { name })
    : http(route(name) + '/audit', 'POST')
export const dismissAudit = (name, id) =>
  embedded
    ? request('dismissAudit', { name, id })
    : http(route(name) + '/audit/' + encodeURIComponent(id), 'DELETE')
export const clearAudit = (name) =>
  embedded
    ? request('clearAudit', { name })
    : http(route(name) + '/audit', 'DELETE')
export const openInEditor = (name) => request('openInEditor', { name })
export const pickVault = () => request('pickVault')
export async function exportMarkdown(name, data) {
  const suggestedName = name.split('/').pop() + '-outline.md',
    mimeType = 'text/markdown'
  if (frame) return frame.files.saveAs({ suggestedName, mimeType, data })
  if (desktop)
    return request('exportMarkdown', { suggestedName, mimeType, data })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type: mimeType }))
  link.download = suggestedName
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 2000)
}
export async function putAsset(file, blob) {
  if (!embedded) return http('/assets/' + file, 'PUT', blob)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  for (let at = 0; at < bytes.length; at += 98304) {
    const part = bytes.subarray(at, at + 98304)
    let text = ''
    for (let i = 0; i < part.length; i += 8192)
      text += String.fromCharCode(...part.subarray(i, i + 8192))
    await request('putAsset', {
      file,
      at,
      data: btoa(text),
      total: bytes.length,
    })
  }
}
export async function loadAsset(img, file) {
  if (!embedded) {
    img.src = '/assets/' + file
    return
  }
  try {
    let at = 0,
      data = '',
      part
    do {
      part = await request('getAsset', { file, at })
      data += part.data
      at += part.size
    } while (at < part.total)
    img.src = 'data:' + part.mime + ';base64,' + data
  } catch {
    img.alt = file
  }
}
export function safeExternal(url) {
  if (
    typeof url !== 'string' ||
    !/^(?:https?:\/\/|mailto:)[^\s\\]+$/i.test(url)
  )
    return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'mailto:' ? !!parsed.pathname : !!parsed.hostname
  } catch {
    return false
  }
}
export async function openExternal(url) {
  if (!safeExternal(url)) throw Error('Invalid URL')
  if (frame) return frame.shell.openExternal({ url })
  if (desktop) return desktop.openExternal(url)
  window.open(url, '_blank', 'noopener,noreferrer')
}
export const transport = {
  openExternal,
  safeExternal,
  getLibraryOpen: () => request('getLibraryOpen'),
  setLibraryOpen: (open) => request('setLibraryOpen', { open }),
  listNotes,
  getNote,
  saveNote,
  createNote,
  renameNote,
  deleteNote,
  getNoteMeta,
  createFromTemplate,
  splitSegment,
  splitPolish,
  splitLink,
  splitLegacy,
  auditNote,
  dismissAudit,
  clearAudit,
  openInEditor,
  pickVault: desktop ? pickVault : null,
  exportMarkdown,
  putAsset,
  loadAsset,
  async start() {
    if (desktop) {
      const { dir, name } = await request('start')
      transport.dir = dir
      return name
    }
    return embedded
      ? null
      : decodeURIComponent(location.hash.slice(1)) || 'note'
  },
  view() {},
  onCommand() {},
  editor,
  embedded,
  host,
}
