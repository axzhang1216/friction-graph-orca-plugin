import { assert, mockHost, mountWorker, test } from 'orca/testing'
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as main from './worker.mjs'
test('vault CRUD, assets, three-stage split and read-only audit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'fg-plugin-'))
  const host = mockHost({ settings: { vaultPath: root } })
  const w = await mountWorker(main, { host })
  const call = (op, input = {}) => w.request('fg.' + op, input)
  const old = process.env.FG_OFFLINE_ONLY
  process.env.FG_OFFLINE_ONLY = '1'
  try {
    assert.deepEqual(await call('listNotes'), [])
    const { name } = await call('createNote', { name: '试验' })
    const { audit, vault, ...g } = await call('getNote', { name })
    g.nodes = ['条件一', '条件二', '结论', '等价', '互斥'].map((text, i) => ({
      id: 'n' + i,
      text,
      x: i * 240,
      y: 80,
      kind: 'statement',
    }))
    g.edges = ['condition', 'causal', 'equivalent', 'exclusive'].map(
      (type, i) => ({
        id: 'e' + i,
        type,
        from: 'n' + i,
        to: 'n' + (i < 2 ? 2 : i + 1),
      }),
    )
    g.raw = '---\ntitle: 测试\n---\n因为下雨，所以带伞。'
    await call('saveNote', { name, g, vault })
    assert.equal((await call('listNotes'))[0].name, name)
    assert.equal((await call('getNoteMeta', { name })).title, '测试')
    assert.equal((await call('getNote', { name })).raw, g.raw)
    const raw = '因为下雨，所以带伞。'
    const { segments } = await call('splitSegment', { raw })
    const { statements, rate } = await call('splitPolish', { raw, segments })
    assert.equal(rate, 100)
    assert.equal((await call('splitLink', { raw, statements })).edges.length, 1)
    assert.equal((await call('splitLegacy', { raw })).nodes.length, 2)
    const base = join(root, name)
    const snapshot = () =>
      ['.md', '.graph.yaml', '.layout.json'].map((ext) =>
        readFileSync(base + ext),
      )
    const before = snapshot()
    const result = await call('auditNote', { name })
    assert.equal(result.engine.mode, 'fallback')
    assert.equal(result.items.length, 5)
    await call('dismissAudit', { name, id: result.items[0].id })
    assert.equal((await call('currentAudit', { name })).items.length, 4)
    await call('clearAudit', { name })
    assert.deepEqual(snapshot(), before)
    const text = readFileSync(base + '.graph.yaml', 'utf8')
    assert.equal((await call('editorLoad', { text })).name, name)
    await call('editorSave', {
      name,
      g: { ...g, raw: '修改' },
      previousRaw: g.raw,
    })
    assert.equal(readFileSync(base + '.graph.yaml', 'utf8'), text)
    await call('putAsset', { file: 'test.png', at: 0, total: 3, data: 'AQID' })
    assert.equal(
      (await call('getAsset', { file: 'test.png', at: 0 })).data,
      'AQID',
    )
    await call('deleteNote', { name })
    assert.deepEqual(await call('listNotes'), [])
    await call('createNote', { name: '研究/草稿' })
    await call('renameNote', { name: '研究/草稿', newName: '项目/计划' })
    assert.equal((await call('listNotes'))[0].folder, '项目')
    await call('deleteNote', { name: '项目/计划' })
    assert.deepEqual(await call('listNotes'), [])
    assert.deepEqual(w.refusals, [])
  } finally {
    if (old === undefined) delete process.env.FG_OFFLINE_ONLY
    else process.env.FG_OFFLINE_ONLY = old
    await w.deactivate()
    rmSync(root, { recursive: true, force: true })
  }
})
test('workspace vault and independent editor command', async () => {
  const path = mkdtempSync(join(tmpdir(), 'fg-workspace-'))
  const host = mockHost({
    results: {
      'workspace.readContext': {
        workspaceId: 'w',
        branch: 'main',
        displayName: 'fixture',
        terminals: [],
      },
      'workspace.list': {
        workspaces: [
          {
            id: 'w',
            kind: 'folder',
            name: 'fixture',
            branch: null,
            path,
            hostId: 'local',
          },
        ],
        truncated: false,
        statusTruncated: false,
      },
      'editor.open': { opened: true },
      'commands.run': { ran: true },
    },
  })
  const w = await mountWorker(main, { host })
  try {
    assert.equal(await w.request('fg.listNotes', {}), null)
    mkdirSync(join(path, 'vault'))
    const { name } = await w.request('fg.createNote', { name: '草稿' })
    assert.equal((await w.request('fg.openInEditor', { name })).opened, true)
    await w.command('friction-graph.openPanel')
    assert.deepEqual(w.refusals, [])
  } finally {
    await w.deactivate()
    rmSync(path, { recursive: true, force: true })
  }
})
import http from 'node:http'
test('worker respects per-request local Magpie endpoints and model settings', async () => {
  const root = mkdtempSync(join(tmpdir(), 'fg-model-settings-'))
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    if (req.url === '/v1/chat/completions' && body.model === 'custom-llm') {
      const content = JSON.stringify({ segments: ['先洗米', '然后按键'] })
      return res.end(JSON.stringify({ choices: [{ message: { content } }] }))
    }
    if (req.url === '/v1/decisions' && body.model === 'custom-decision') {
      const answers = Object.fromEntries(
        Object.keys(body.questions).map((key) => [
          key,
          { type: 'choice', choice: 'sequence' },
        ]),
      )
      return res.end(JSON.stringify({ answers }))
    }
    res.writeHead(400)
    res.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const saved = process.env.FG_OFFLINE_ONLY
  process.env.FG_OFFLINE_ONLY = '0'
  const host = mockHost({
    settings: {
      vaultPath: root,
      magpieUrl: 'http://127.0.0.1:' + server.address().port,
      llmModel: 'custom-llm',
      decisionModel: 'custom-decision',
    },
  })
  const w = await mountWorker(main, { host })
  try {
    const raw = '先洗米，然后按键。'
    const result = await w.request('fg.splitSegment', { raw })
    assert.equal(result.engine.mode, 'ai')
    const statements = result.segments.map(({ id, text }) => ({
      id,
      text,
      originalText: text,
    }))
    const linked = await w.request('fg.splitLink', { raw, statements })
    assert.equal(linked.engine.mode, 'ai')
    assert.equal(linked.edges[0].type, 'sequence')
    assert.deepEqual(w.refusals, [])
  } finally {
    await w.deactivate()
    if (saved === undefined) delete process.env.FG_OFFLINE_ONLY
    else process.env.FG_OFFLINE_ONLY = saved
    server.close()
    rmSync(root, { recursive: true, force: true })
  }
})
