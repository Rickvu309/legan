import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { createRequire } from 'node:module'
import { Readable } from 'node:stream'
import { requestId, sleep, until } from './world.mjs'

const address = new URL('https://mcp.localhost/mcp')

export async function press(page, name, role = 'button') {
  const node = await page.find(role, name, 8000)
  assert.ok(node, `Missing ${role} ${name}`)
  await page.pointer(node)
}

async function loopback(port, sent) {
  const url = new URL(sent.url)
  assert.equal(url.origin, address.origin)
  const body = sent.body && Buffer.from(await sent.arrayBuffer())
  const out = request({
    host: '127.0.0.1', port, method: sent.method, path: url.pathname + url.search, signal: sent.signal,
    headers: { ...Object.fromEntries(sent.headers), host: url.host, ...(body && { 'content-length': body.length }) },
  })
  out.end(body)
  const [response] = await once(out, 'response')
  const status = response.statusCode
  const empty = [202, 204, 304].includes(status) || sent.method === 'HEAD'
  if (empty) response.resume()
  return new Response(empty ? null : Readable.toWeb(response), { status, headers: response.headers })
}

export async function outsideAgent(page, { site, server }, name, project) {
  const { Client, StreamableHTTPClientTransport, UnauthorizedError } = createRequire(new URL('../../../server/package.json', import.meta.url))('@modelcontextprotocol/client')
  let returned
  const callback = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/callback') {
      returned = url.searchParams
      return res.writeHead(303, { location: '/done' }).end()
    }
    res.writeHead(200, { 'content-type': 'text/plain' }).end('Back in the app')
  })
  callback.listen(0, '127.0.0.1')
  await once(callback, 'listening')
  const redirectUrl = `http://127.0.0.1:${callback.address().port}/callback`
  let tokens, clientInfo, verifier, consent, discovery
  const authProvider = {
    discoveryState: () => discovery,
    saveDiscoveryState: state => { discovery = state },
    redirectUrl, clientMetadata: { client_name: name, redirect_uris: [redirectUrl] },
    clientInformation: () => clientInfo,
    saveClientInformation: info => { clientInfo = info },
    tokens: () => tokens,
    saveTokens: next => { tokens = next },
    redirectToAuthorization: url => { consent = url },
    saveCodeVerifier: code => { verifier = code },
    codeVerifier: () => verifier,
    invalidateCredentials: what => {
      if (what === 'client') clientInfo = undefined
      else tokens = undefined
    },
  }
  const statuses = []
  let drop = false
  let lost
  const send = async (input, init) => {
    const sent = new Request(input, init)
    const answer = await loopback(new URL(server).port, sent)
    if (sent.url === address.href && sent.method === 'POST') {
      statuses.push(answer.status)
      if (drop) {
        drop = false
        const text = await answer.text()
        const event = text.split('\n').findLast(line => line.startsWith('data:'))
        lost = JSON.parse(event ? event.slice(5) : text).result
        throw new TypeError('Lost the answer')
      }
    }
    return answer
  }
  const open = () => {
    const transport = new StreamableHTTPClientTransport(address, { authProvider, fetch: send })
    const client = new Client({ name, version: '1' })
    return { client, transport, ready: client.connect(transport) }
  }
  const first = open()
  try {
    await assert.rejects(first.ready, UnauthorizedError)
    assert.equal(consent.origin, site)
    await page.go(consent.href)
    await press(page, 'Full control', 'radio')
    if (project) {
      await press(page, 'Only chosen projects', 'radio')
      await press(page, project, 'checkbox')
    }
    await sleep(550)
    await press(page, 'Allow')
    await until(() => returned, 'the browser to return from consent', 8000)
    await first.transport.finishAuth(returned)
  } finally {
    callback.close()
    await first.client.close()
  }
  const { client, ready } = open()
  await ready
  const tools = []
  let cursor
  do {
    const page = await client.listTools({ cursor })
    tools.push(...page.tools)
    cursor = page.nextCursor
  } while (cursor)
  const writes = tools.filter(tool => tool.inputSchema.properties?.request_id).map(tool => tool.name)
  const call = (name, args = {}) => client.callTool({ name, arguments: { ...(writes.includes(name) && { request_id: requestId() }), ...args } })
  const use = async (name, args) => {
    const result = await call(name, args)
    assert.ok(!result.isError, `${name} answered ${result.content[0].text}`)
    return result.structuredContent
  }
  const read = async (id, from) => {
    const { records: [record] } = await use('read', { ids: [id], from })
    assert.ok(!record.missing && !record.refused, `Could not read ${id}`)
    return record
  }
  return {
    name, tools, writes, call, use, read,
    async lose(name, args) {
      drop = true
      lost = null
      await assert.rejects(call(name, args), /Lost the answer/)
      assert.ok(lost && !lost.isError, `${name} answered ${lost?.content[0].text}`)
      return lost.structuredContent
    },
    async disconnected() {
      statuses.length = 0
      await assert.rejects(call('status'), UnauthorizedError)
      assert.equal(statuses[0], 401)
    },
    close: () => client.close(),
  }
}

async function planOrder(agent, issue, repository, steps) {
  const { title, project: { id: project } } = await agent.read(issue)
  const criteria = [{ text: 'Items at or below their threshold are listed' }]
  const requirement = await agent.use('save_record', { kind: 'requirement', project, title, criteria, text: 'List items to reorder each morning.' })
  const blueprint = await agent.use('save_record', { kind: 'blueprint', project, title: 'Low stock list', requirements: [requirement.id], text: 'Add lowStock(items) to src/stock.mjs.' })
  const saved = await agent.read(requirement.id)
  assert.deepEqual(saved.parts.filter(p => p.part === 'criterion').map(p => p.text.split('\nId: ')[0]), criteria.map(c => c.text))
  await agent.read(blueprint.id)
  await agent.use('approve_blueprint', { id: blueprint.id })
  const order = await agent.use('save_record', { kind: 'work_order', project, title, blueprint: blueprint.id, criteria, repository, text: `[stand-in:work:${steps}] Add lowStock(items) to src/stock.mjs.` })
  await agent.use('set_order', { id: order.id, revision: order.rev, action: 'ready' })
  return { order, requirement, blueprint }
}

export async function reached(agent, id, status, timeout = 60000) {
  let cursor
  return until(async () => {
    const result = await agent.use('wait', { id, cursor })
    cursor = result.cursor
    if (result.status === status) return result
    assert.ok(!['failed', 'lost', 'stopped', 'done', 'delivered'].includes(result.status), `${id} ended ${result.status} before ${status}`)
  }, `${id} to be ${status}`, timeout)
}

export async function inspectBuild(agent, id, expected, several = false) {
  const attempt = await agent.read(id)
  assert.deepEqual(attempt.parts.filter(p => p.part === 'check').map(p => p.status), [expected])
  let from = JSON.parse(attempt.change.match(/from (".*")$/)[1])
  let patch = ''
  for (let n = 1; from; n++) {
    const part = await agent.read(id, from)
    assert.equal(part.page, n)
    if (several) assert.ok(part.pages > 1)
    assert.equal(Boolean(part.from), n < part.pages)
    patch += part.text
    if (!part.from) assert.equal(patch.length, part.characters)
    from = part.from
  }
  assert.match(patch, /lowStock/)
  if (several) assert.match(patch, /Oat milk 1200,11,5/)
  const criteria = attempt.parts.filter(p => p.part === 'criterion').map(p => ({
    id: p.text.match(/Id: (.+)$/)[1], verdict: 'met', reason: 'The stock list includes items at the threshold.',
  }))
  assert.equal(criteria.length, 1)
  return { id, criteria, decision: 'accept' }
}

export async function finishIssue(agent, issue, repository) {
  const plan = await planOrder(agent, issue, repository, 'ask,pages')
  const { order } = plan
  const kind = 'work_order'
  const { started: [id] } = await agent.use('start_work', { kind, ids: [order.id], agent: 'claude', model: 'haiku' })
  assert.ok(id, 'The build started')
  await reached(agent, id, 'waiting_input')
  assert.match((await agent.read(id)).parts.find(p => p.part === 'question').text, /threshold/)
  await agent.use('answer_question', { kind, id, text: 'No, leave it out.' })
  await reached(agent, id, 'done')
  const review = await agent.use('review_work', await inspectBuild(agent, id, 'passed', true))
  assert.equal(review.decision, 'accepted')
  await inspectBuild(agent, id, 'passed')
  const { commit } = await agent.read(id)
  const delivery = await agent.use('deliver_work', { id, review: review.id })
  await reached(agent, delivery.id, 'delivered')
  const delivered = await agent.read(delivery.id)
  const url = delivered.pull_request.text
  assert.equal(delivered.pull_request_state, 'open')
  await agent.use('comment', { issue, text: url })
  const fresh = await agent.read(issue)
  assert.ok(fresh.parts.some(p => p.part === 'comment' && p.text.includes(url)))
  await agent.use('save_issue', { id: issue, expected: fresh.rev, status: 'done' })
  assert.equal((await agent.read(issue)).status, 'done')
  return { ...plan, delivered, url, commit }
}

export function losingAnswers(agent) {
  const repeated = new Set()
  return {
    ...agent,
    async use(name, args) {
      if (!agent.writes.includes(name)) return agent.use(name, args)
      const sent = { request_id: requestId(), ...args }
      const lost = await agent.lose(name, sent)
      const answer = await agent.use(name, sent)
      assert.deepEqual(answer, lost, name)
      repeated.add(name)
      return answer
    },
    covered() {
      assert.deepEqual([...repeated].sort(), [...agent.writes].sort())
    },
  }
}

const suggestion = { kind: 'requirement', title: 'Restock', text: 'Order more stock.', why: 'Keep shelves full.' }

export async function tryEveryTool(limited, full, repository) {
  const before = await limited.use('status')
  assert.equal(before.projects.total, 1)
  const { id: project } = await full.use('save_project', { name: 'Far shelf' })
  const target = requestId()
  const { id: issue } = await full.use('save_issue', { title: 'Far stock', project, request_id: target })
  const { id: document } = await full.use('save_document', { title: 'Far notes', project, text: 'On the far shelf' })
  const { id: suggested } = await full.use('suggest_record', { ...suggestion, project })
  const plan = await planOrder(full, issue, repository, 'good')
  const kind = 'work_order'
  const { started: [attempt] } = await full.use('start_work', { kind, ids: [plan.order.id] })
  await reached(full, attempt, 'done')
  const decision = await inspectBuild(full, attempt, 'passed')
  const { id: review } = await full.use('review_work', decision)
  const { blueprint, requirement } = plan
  const { id: run } = await full.use('start_work', { ids: [issue], agent: 'claude', model: 'haiku' })
  const ids = { project, issue, document, suggested, attempt, review, target, run, order: plan.order.id, blueprint: blueprint.id, requirement: requirement.id }
  const missing = Object.fromEntries(Object.entries(ids).map(([key, id]) => [key, id.replace(/[a-z0-9]+(?=(:1)?$)/i, word => /^\d+$/.test(word) ? '999999' : 'Z'.repeat(word.length))]))
  const inputs = p => ({
    status: {},
    find: { project: p.project },
    read: { ids: [p.issue, p.project, p.document, p.order, p.attempt, p.review, p.run, p.blueprint, p.requirement] },
    wait: { id: p.run },
    save_issue: { id: p.issue, status: 'done' },
    save_project: { id: p.project, name: 'New shelf', expected: 1 },
    save_document: { id: p.document, revision: 1, text: 'New notes' },
    comment: { issue: p.issue, text: 'Counted' },
    delete: { kind: 'issue', id: p.issue, revision: 1 },
    undo: { target: p.target },
    save_record: { kind: 'requirement', id: p.requirement, revision: 1, title: 'Changed' },
    suggest_record: { ...suggestion, project: p.project },
    suggest_text: { id: p.requirement, title: 'Changed', mark: 'earlier', why: suggestion.why },
    take_back: { id: p.suggested },
    approve_blueprint: { id: p.blueprint },
    set_order: { id: p.order, revision: 1, action: 'cancel' },
    start_work: { ids: [p.order], kind },
    answer_question: { kind, id: p.attempt, text: 'No' },
    stop_work: { id: p.run },
    run_checks: { id: p.attempt },
    go_on: { id: p.attempt },
    review_work: { ...decision, id: p.attempt },
    deliver_work: { id: p.attempt, review: p.review },
  })
  const far = inputs(ids)
  const gone = inputs(missing)
  assert.deepEqual(limited.tools.map(tool => tool.name).sort(), Object.keys(far).sort())
  for (const { name } of limited.tools) {
    if (name === 'status') {
      assert.deepEqual(await limited.use(name), before)
      continue
    }
    const answer = await limited.call(name, far[name])
    const absent = await limited.call(name, gone[name])
    if (name === 'read') {
      for (const [i, id] of far.read.ids.entries()) {
        assert.deepEqual(answer.structuredContent.records[i], { id, missing: true })
        answer.structuredContent.records[i].id = gone.read.ids[i]
        answer.content[0].text = answer.content[0].text.replace(id + ': ', gone.read.ids[i] + ': ')
      }
    } else if (name !== 'find') assert.ok(answer.isError, name)
    assert.deepEqual(answer, absent, name)
  }
}
