import { assetHandlers } from './core/assets.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import {
  names,
  listNotes,
  createNote,
  deleteNote,
  renameNote,
  notePath,
  read,
  replace,
  readNote,
  writeNote,
  layers,
} from './core/vault.mjs'
import { split, segment, polish, link, withModels } from './core/split.mjs'
import { auditGraph, dismiss, readAudit, meta } from './core/review.mjs'
import { scaffold, templates } from './core/public/logic.js'

const exists = (file) => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()
const directory = (file) =>
  fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory()
const digest = (text) => createHash('sha256').update(text).digest('hex')
async function workspace(orca) {
  const context = await orca.host.call('workspace.readContext')
  if (!context?.workspaceId) return
  const { workspaces } = await orca.host.call('workspace.list')
  return workspaces.find(
    (w) => w.id === context.workspaceId && (!w.hostId || w.hostId === 'local'),
  )
}
async function vault(orca) {
  const configured = (await orca.settings.get('vaultPath'))?.trim()
  const folder = configured || (await workspace(orca))?.path
  if (!folder || !path.isAbsolute(folder)) return null
  const root = path.resolve(folder, configured ? '' : 'vault')
  return directory(root) ? root : null
}
async function models(orca, fn) {
  const url = new URL(
    (await orca.settings.get('magpieUrl')) || 'http://127.0.0.1:3425',
  )
  if (
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !['http:', 'https:'].includes(url.protocol)
  )
    throw Error('Local Magpie required')
  const base = url.origin + '/v1/'
  const chat = base + 'chat/completions'
  return withModels(
    {
      chat,
      auditChat: chat,
      decisions: base + 'decisions',
      llm:
        (await orca.settings.get('llmModel')) || 'deepseek/deepseek-v4-flash',
      decision:
        (await orca.settings.get('decisionModel')) ||
        'openrouter/typesafe/jev-1.16',
    },
    fn,
  )
}
function companions(base) {
  return {
    raw: read(base + '.md') ?? '',
    layout: JSON.parse(read(base + '.layout.json') || '{}'),
    audit: readAudit(base),
  }
}
export default function activate(orca) {
  orca.panels.handle(
    'fg.getLibraryOpen',
    async () => !!(await orca.storage.get('libraryOpen')),
  )
  orca.panels.handle('fg.setLibraryOpen', async ({ open }) => {
    await orca.storage.set('libraryOpen', !!open)
    return {}
  })
  for (const op of ['getDraft', 'saveDraft', 'deleteDraft']) {
    orca.panels.handle('fg.' + op, async ({ id, g }) => {
      if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Draft')
      const key = 'draft-' + id
      if (op === 'getDraft') return (await orca.storage.get(key)) ?? null
      if (op === 'deleteDraft') await orca.storage.delete(key)
      else {
        const [, layout, raw] = layers(g)
        await orca.storage.set(key, { layout: JSON.parse(layout), raw })
      }
      return {}
    })
  }
  const revisions = new Map()
  const handle = (op, fn) =>
    orca.panels.handle('fg.' + op, async (input = {}) => {
      const root = await vault(orca)
      if (!root) {
        if (['listNotes', 'editorLoad', 'getNoteMeta'].includes(op)) return null
        throw Error('No vault')
      }
      const token = digest(root)
      if (input.vault && token !== input.vault) throw Error('Vault changed')
      const file = (name) => notePath(root, name, op === 'saveNote')
      return fn(input, { root, token, file })
    })
  for (const [op, fn] of Object.entries({
    splitSegment: segment,
    splitPolish: polish,
    splitLink: link,
    splitLegacy: split,
  }))
    orca.panels.handle('fg.' + op, (data) => models(orca, () => fn(data)))
  handle('listNotes', (_, { root }) => listNotes(root))
  handle('createNote', ({ name }, { root }) => createNote(root, name))
  handle('renameNote', ({ name, newName }, { root }) =>
    renameNote(root, name, newName),
  )
  handle('getNoteMeta', ({ name }, { file }) => meta(file(name), name))
  handle('getNote', async ({ name }, { file, token }) => {
    const base = file(name)
    const g = readNote(base)
    await orca.storage.set('current', { name, token })
    return { ...g, audit: readAudit(base), vault: token }
  })
  handle('saveNote', ({ name, g, writer, revision }, { file, token }) => {
    const key = token + ':' + name + ':' + writer
    if (writer && revisions.get(key) >= revision) return {}
    writeNote(file(name), g)
    if (writer) {
      revisions.set(key, revision)
      if (revisions.size > 2048) revisions.delete(revisions.keys().next().value)
    }
    return {}
  })
  handle('deleteNote', ({ name }, { root }) => deleteNote(root, name))
  handle('createFromTemplate', ({ index }, { file }) => {
    if (!Number.isInteger(index) || !templates[index]) throw Error('Template')
    const name = templates[index][0] + '-' + randomUUID()
    writeNote(file(name), { ...scaffold(index), view: { newTemplate: true } })
    return { name }
  })
  handle('auditNote', ({ name }, { file }) =>
    models(orca, () => auditGraph(file(name))),
  )
  handle('currentAudit', ({ name }, { file }) => readAudit(file(name)))
  handle('dismissAudit', ({ name, id }, { file }) => {
    if (!id) throw Error('ID')
    return dismiss(file(name), id)
  })
  handle('clearAudit', ({ name }, { file }) => dismiss(file(name)))
  // No path is available to an isolated editor. Only associate an exact, unique match.
  handle('editorLoad', async ({ text }, { root, token, file }) => {
    const matches = names(root, '.graph.yaml').filter(
      (n) =>
        read(file(n) + '.graph.yaml').replaceAll('\r\n', '\n') ===
        text.replaceAll('\r\n', '\n'),
    )
    if (matches.length !== 1) return null
    const name = matches[0]
    await orca.storage.set('current', { name, token })
    return { name, vault: token, ...companions(file(name)) }
  })
  handle('editorSave', ({ name, g, previousRaw }, { file }) => {
    const base = file(name)
    if (!exists(base + '.graph.yaml')) throw Error('Graph unavailable')
    const [, layout, raw] = layers(g)
    const disk = read(base + '.md')
    if ((disk ?? '') !== previousRaw && raw !== previousRaw && raw !== disk)
      throw Error('Markdown changed')
    if (disk === null || (raw !== previousRaw && disk !== raw))
      replace(base + '.md', raw)
    if (read(base + '.layout.json') !== layout)
      replace(base + '.layout.json', layout)
    return {}
  })
  assetHandlers(handle)
  async function open(base) {
    const ws = await workspace(orca)
    if (!ws) return { opened: false }
    const graph = base + '.graph.yaml'
    const relative = path.relative(ws.path, graph)
    if (relative.startsWith('..') || path.isAbsolute(relative))
      return { opened: false }
    if (!exists(graph)) {
      if (!exists(base + '.md')) return { opened: false }
      writeNote(base, readNote(base))
    }
    return orca.host.call('editor.open', {
      workspaceId: ws.id,
      path: relative.replaceAll('\\', '/'),
    })
  }
  handle('openInEditor', ({ name }, { file }) => open(file(name)))
  orca.commands.register('friction-graph.openPanel', async () => {
    await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
    orca.panels.post('fg.picker', {})
  })
  orca.commands.register('friction-graph.openSample', async () => {
    const root = await vault(orca)
    if (root && exists(path.join(root, 'sample.graph.yaml')))
      return open(path.join(root, 'sample'))
  })
  orca.commands.register('friction-graph.auditCurrent', async () => {
    const current = await orca.storage.get('current')
    const root = await vault(orca)
    if (!root || !current?.name || current.token !== digest(root)) return
    await models(orca, () => auditGraph(notePath(root, current.name)))
    orca.panels.post('fg.audit', current.name)
  })
}
