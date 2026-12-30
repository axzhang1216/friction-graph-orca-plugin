import { test, assert, mockEditorHost } from 'orca/testing'
import { startSession, merge } from './app/session.js'
import { parse, stringify } from './app/yaml.js'

test('editor merges overlapping saves by node and edge id and remembers camera', async () => {
  const base = {
    format: 'friction-graph-2',
    nodes: [
      { id: 'root', text: '原话' },
      { id: 'a', text: 'a' },
    ],
    edges: [{ id: 'ea', from: 'root', to: 'a', type: 'causal' }],
    assets: [],
    order: [],
  }
  const host = mockEditorHost({ text: stringify(base) })
  const doc = await startSession(host.orca.document)
  try {
    const mine = structuredClone(doc.value)
    mine.nodes[0].state = 'doubt'
    mine.nodes.push({ id: 'mine', text: '我的' })
    mine.edges[0].note = '原边备注'
    mine.edges.push({ id: 'em', from: 'a', to: 'mine', type: 'condition' })
    const outside = structuredClone(base)
    outside.nodes[0].text = '外部修订'
    outside.nodes.unshift({ id: 'bot', text: '外部' })
    outside.edges[0].type = 'sequence'
    outside.edges.push({ id: 'eb', from: 'bot', to: 'a', type: 'causal' })
    doc.change(mine)
    host.replace(stringify(outside))
    await host.flush()
    const value = parse(host.text)
    assert.deepEqual(
      value.nodes.map((n) => n.id),
      ['bot', 'root', 'a', 'mine'],
    )
    assert.equal(value.nodes[1].text, '外部修订')
    assert.equal(value.nodes[1].state, 'doubt')
    assert.deepEqual(
      value.edges.map((n) => n.id),
      ['ea', 'eb', 'em'],
    )
    assert.equal(value.edges[0].type, 'sequence')
    assert.equal(value.edges[0].note, '原边备注')
    const api = host.orca.document
    if ('setViewState' in api) {
      const view = { zoom: 1.5, pan: { x: 10, y: 20 } }
      api.setViewState(view)
      assert.deepEqual(await api.getViewState(), view)
    }
    const removed = merge(base, { ...base, nodes: [base.nodes[1]] }, base)
    assert.deepEqual(removed.edges, [])
  } finally {
    doc.dispose()
    host.dispose()
  }
})

test('QOC editor merges independent cells and resolves concurrent criterion numbers', () => {
  const qoc = {
    questions: [{ id: 'q', text: '问题', scenarios: [] }],
    options: [{ id: 'o', text: '方案', questionId: 'q', status: 'active' }],
    criteria: [],
    assessments: [],
  }
  const base = { mode: 'qoc', qoc, nodes: [], edges: [], assets: [], order: [] }
  const variant = (id) => {
    const g = structuredClone(base)
    g.qoc.criteria.push({ id, code: 'C1', text: id, weight: 'must' })
    g.qoc.assessments.push({
      id: 'a' + id,
      optionId: 'o',
      criterionId: id,
      status: 'pass',
      evidence: id,
    })
    return g
  }
  const result = merge(base, variant('outer'), variant('inner'))
  assert.deepEqual(
    result.qoc.criteria.map((c) => c.code),
    ['C1', 'C2'],
  )
  assert.deepEqual(
    result.qoc.assessments.map((a) => a.evidence),
    ['outer', 'inner'],
  )
})
