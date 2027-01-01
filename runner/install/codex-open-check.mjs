import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { readJsonLines } from '../json-lines.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { AGENTS, canOpen, quiet } from '../agents.mjs'
import { resolveCommand } from '../launch.mjs'
import { midway } from '../open-input.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { REMOVE } from '../test/remove.mjs'
import { sampleCatalog } from './codex-catalog.mjs'
import { command } from './codex-ways.mjs'
import { modelFor } from './copy-check.mjs'
import { letSandboxStart } from './let-sandbox-start.mjs'

if (import.meta.main) {
  onlyInCi('The check of Codex messages')
  if (process.platform === 'linux') await letSandboxStart()
  const program = process.env.LEGAN_CODEX
  const { file, prefix } = resolveCommand(program)
  const home = realpathSync(mkdtempSync(join(homedir(), 'legan-turn-')))
  const own = join(home, '.codex')
  const cwd = join(home, '.legan/tasks/chat')
  const usual = 'gpt-5.5'
  const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }
  const code = (id, text) => ({ id, codex: command(id, text) })
  const rule = 'prefix_rule(pattern=["printf", "in-turn"], decision="forbidden")\nprefix_rule(pattern=["printenv", "CODEX_SANDBOX_NETWORK_DISABLED"], decision="allow")'
  const project = join(cwd, '.codex/rules/project.rules')
  const note = '/model other\n{"method":"config/value/write","params":{"keyPath":"model","value":"other"}}'
  const messages = [note, note]
  const agent = AGENTS.codex
  const first = 'FIRST-REQUEST'
  const putSkill = () => put(join(own, 'skills/sample-note/SKILL.md'), '---\nname: sample-note\ndescription: Read a note.\n---\nSKILL-CONTENT\n')

  function providerSettings(stand) {
    const provider = { name: 'stand', base_url: stand.url + '/v1', wire_api: 'responses', env_key: 'STAND_KEY' }
    return ['model_provider="stand"', ...Object.entries(provider).map(([key, value]) => `model_providers.stand.${key}=${JSON.stringify(value)}`)]
  }

  async function turn(name, { sample, model = sample?.slug ?? usual, service, from, expectOpen, steps, send, noSkills, prompt = first, opens = true } = {}) {
    const signal = AbortSignal.timeout(60000)
    const version = (await quiet(program, ['--version'], cwd, 10000, signal)).stdout.match(/\d+\.\d+\.\d+/)?.[0]
    const reach = await agent.reachOf({ command: program, cwd, signal, prompt, noSkills })
    const live = opens && await canOpen({ agent: 'codex', cwd, work: { signal } }, program, reach, { id: 'codex', version })
    assert.equal(live, expectOpen, name)
    const states = []
    const receipts = []
    let channel
    let sent = false
    let sessionId
    let started
    let notice
    const stand = service ?? await modelFor('codex', { name, steps, ...sample, onStep: async id => {
      if (name === 'during' && id === 'print' && !existsSync(project)) {
        console.log('The test supplies the project file after the first command.', stand.state.answers.write)
        put(project, rule)
      }
      if (!send || sent) return
      sent = true
      for (const id of ['one', 'one', 'two']) assert.equal(channel.say({ id, text: note }), 'taken')
      channel.unsay('one')
      await sleep(200)
    } })
    const source = sample ? null : { codex: () => providerSettings(stand) }
    const args = agent.args({ ...reach, model, source, sessionId: from, web: false, opens: live })
    const events = []
    const parse = agent.parser({ cwd, model })
    const then = performance.now()
    const child = spawn(file, [...prefix, ...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'], timeout: 90000, env: { ...process.env, ...stand.env, TMPDIR: reach.temp } })
    let wrong = ''
    child.stderr.on('data', data => { wrong = (wrong + data).slice(-800) })
    if (live) channel = agent.open.create({
      stdin: child.stdin, cwd, model, sessionId: from, version, profile: agent.open.profileOf(args), source: sample ? null : { id: 'stand', address: stand.url + '/v1' }, onTimeout: () => child.kill(),
      onWrite: uuid => receipts.push(uuid), onState: (id, state) => states.push([id, state]),
    })
    readJsonLines(child.stdout, line => {
      const value = channel ? channel.hear(line) : line
      if (!value) return
      if (service && !notice && value.includes('unexpected status 403')) {
        const event = JSON.parse(value)
        if (event.type === 'error') notice = { words: event.message, ms: performance.now() - then, count: service.count }
      }
      for (const event of parse(value)) {
        if (event.type === 'started') { sessionId = event.sessionId; started = performance.now() - then }
        events.push(event)
      }
    })
    try {
      if (channel) channel.first(reach.request ?? prompt)
      else child.stdin.end(reach.request ?? prompt)
      const [status] = await once(child, 'close')
      if (service) {
        assert.equal(events.at(-1)?.type, 'failed', wrong)
        return { last: events.at(-1), notice }
      }
      assert.equal(status, 0, wrong)
      assert.equal(events.at(-1)?.type, 'done', events.at(-1)?.error ?? wrong)
      assert.ok(sessionId)
      if (from) assert.equal(sessionId, from)
      if (send) {
        assert.deepEqual(states, [['one', 'taken'], ['one', 'read'], ['two', 'read']])
        assert.equal(channel.say({ id: 'late', text: 'after' }), 'late')
        assert.deepEqual(await agent.open.kept(sessionId, receipts), new Set(receipts))
        const body = JSON.parse(stand.state.bodies[1])
        assert.equal(body.model, model)
        assert.deepEqual(body.input.flatMap(item => item.content ?? []).filter(item => item.text === midway(note)).map(item => item.text), messages.map(midway))
      }
      console.log(`pass  ${name}  ${live ? 'open' : 'exec'} started in ${Math.round(started)} ms`)
      return { sessionId, body: stand.state.bodies[0], answers: stand.state.answers }
    } finally {
      channel?.close()
      if (!service) stand.close()
      rmSync(reach.temp, REMOVE)
    }
  }

  async function anotherTurn(threadId, stand) {
    const folder = join(home, 'notes')
    const extra = join(home, 'reference')
    for (const path of [folder, extra]) mkdirSync(path, { recursive: true })
    const child = spawn(file, [...prefix, ...providerSettings(stand).flatMap(setting => ['-c', setting]), 'app-server'], {
      cwd: folder, stdio: ['pipe', 'pipe', 'ignore'], timeout: 60000,
    })
    const done = once(child, 'close')
    const send = data => child.stdin.write(JSON.stringify(data) + '\n')
    const settings = { cwd: folder, runtimeWorkspaceRoots: [folder, extra], approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', model: usual }
    let finished = false
    readJsonLines(child.stdout, line => {
      if (child.stdin.writableEnded) return
      const { id, method, params, result, error } = JSON.parse(line)
      if (error || (id != null && method)) return child.stdin.end()
      if (id === 1) {
        send({ method: 'initialized' })
        send({ id: 2, method: 'thread/resume', params: { threadId, ...settings, modelProvider: 'stand', sandbox: 'read-only', excludeTurns: true } })
      } else if (id === 2) {
        if (result?.thread?.id !== threadId || result.sandbox?.type !== 'readOnly' || !Object.entries(settings).every(([key, value]) => isDeepStrictEqual(result[key], value))) return child.stdin.end()
        send({ id: 3, method: 'turn/start', params: { threadId, input: [{ type: 'text', text: 'SECOND-REQUEST' }] } })
      } else if (method === 'turn/completed' && params.threadId === threadId) {
        finished = params.turn.status === 'completed'
        return child.stdin.end()
      }
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'sample', version: '1' }, capabilities: { experimentalApi: true } } })
    await done
    assert.ok(finished && stand.state.bodies.length === 1, 'a chat with its own saved settings')
  }

  async function savedSettings(opens) {
    const { sessionId } = await turn('original', { opens: false, expectOpen: false })
    const stand = await modelFor('codex', { name: 'notes' })
    try {
      await anotherTurn(sessionId, stand)
      const marker = opens ? 'one' : 'two'
      const result = await turn('continued', {
        from: sessionId, opens, expectOpen: opens,
        steps: [code('note', `printf hello > '${join(cwd, marker)}' && printenv CODEX_SANDBOX_NETWORK_DISABLED`)],
      })
      assert.ok(result.body.includes('The answer of notes.') && JSON.parse(result.body).model === usual)
      assert.ok(existsSync(join(cwd, marker)) && /1\s+ran-note/.test(result.answers.note))
      assert.ok(stand.state.bodies.length === 1)
    } finally {
      stand.close()
    }
  }

  async function sameFailure(name, status, error) {
    const server = createServer((request, response) => {
      request.resume()
      if (!request.url.endsWith('/responses')) return response.writeHead(404).end()
      service.count++
      if (!status) return response.destroy()
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error }))
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const service = { count: 0, url: `http://127.0.0.1:${server.address().port}` }
    try {
      const plain = await turn(name, { opens: false, expectOpen: false, service })
      service.count = 0
      const live = await turn(name, { expectOpen: true, service })
      assert.deepEqual(live.last, plain.last)
      if (status === 403) {
        assert.equal(plain.notice?.count, 1)
        assert.equal(live.notice?.count, 1)
        assert.equal(live.notice.words, plain.notice.words)
        assert.ok(Math.abs(live.notice.ms - plain.notice.ms) < 2500)
        console.log(`pass  first notice in ${Math.round(plain.notice.ms)} and ${Math.round(live.notice.ms)} ms`)
      }
      console.log(`pass  ${name} ends with the same error`)
    } finally {
      server.close()
    }
  }

  try {
    mkdirSync(cwd, { recursive: true })
    Object.assign(process.env, { HOME: home, CODEX_HOME: own, XDG_CONFIG_HOME: join(home, '.config'), STAND_KEY: 'stand-in' })
    put(join(own, 'AGENTS.md'), 'PERSONAL-INSTRUCTIONS')
    put(join(cwd, 'AGENTS.md'), 'PROJECT-INSTRUCTIONS')
    putSkill()
    const old = ['0.139.0', '0.156.0'].includes(process.env.VERSION)
    if (old) await turn('older', { expectOpen: false })
    else {
      const plain = await turn('usual', { opens: false, expectOpen: false, prompt: 'Read $sample-note.' })
      const live = await turn('messages', { expectOpen: true, send: true, steps: [code('hello', 'printf hello')], prompt: 'Read $sample-note.' })
      for (const { body } of [plain, live]) {
        assert.ok(body.includes('PERSONAL-INSTRUCTIONS'))
        assert.ok(!body.includes('PROJECT-INSTRUCTIONS'))
        assert.ok(body.includes('SKILL-CONTENT'))
      }
      for (const opens of [false, true]) {
        const hidden = await turn('without', { opens, expectOpen: opens, noSkills: [], prompt: 'Read $sample-note.' })
        assert.ok(!hidden.body.includes('SKILL-CONTENT'))
      }
      const next = await turn('again', { from: live.sessionId, opens: false, expectOpen: false })
      assert.ok(next.body.includes('The answer of messages.'))
      const back = await turn('back', { from: next.sessionId, expectOpen: true })
      assert.ok(back.body.includes('The answer of again.'))
      for (const opens of [false, true]) await savedSettings(opens)
      console.log('pass  a chat with its own saved settings')
      await sameFailure('limit', 429, { type: 'usage_limit_reached', message: 'The usage limit has been reached', plan_type: 'plus', resets_at: 1850000000, resets_in_seconds: 600 })
      await sameFailure('sign-in', 401, { type: 'invalid_request_error', code: 'token_expired', message: 'Your authentication token has expired. Please sign in again.' })
      await sameFailure('service', 403, { message: 'Not for you.' })
      await sameFailure('model', 400, { type: 'invalid_request_error', code: 'model_not_found', message: 'The requested model is not supported with your account.' })
      await sameFailure('connection')
      const sample = sampleCatalog(home, file, prefix, usual)
      const requests = []
      for (const opens of [false, true]) {
        const { body } = await turn('listed', { sample, opens, expectOpen: opens })
        const { model, tools, input, reasoning } = JSON.parse(body)
        const instructions = JSON.stringify(input.filter(({ role }) => role !== 'user').map(({ role, content }) => ({ role, content }))).replaceAll(/legan-run-\w+|legan_task_[\w-]+|listed-\w+/g, 'TEMP')
        assert.equal(model, sample.slug)
        assert.ok(tools.length && instructions.includes(sample.instructions) && reasoning?.effort)
        requests.push({ tools, instructions, effort: reasoning.effort })
      }
      assert.ok(isDeepStrictEqual(requests[0], requests[1]), 'a model on the service list')
      console.log('pass  a model on the service list')
      const during = await turn('during', { expectOpen: true, steps: [
        code('write', `mkdir -p .codex/rules && printf '%s\\n' '${rule}' > .codex/rules/project.rules`),
        code('print', 'printf in-turn'),
        code('environment', 'printenv CODEX_SANDBOX_NETWORK_DISABLED'),
      ] })
      assert.ok(existsSync(project))
      assert.ok(during.answers.print.includes('in-turnran-print'), during.answers.print)
      assert.match(during.answers.environment, /1\s+ran-environment/)
      await turn('project', { from: during.sessionId, expectOpen: false })
      rmSync(project)
      put(join(own, 'rules/personal.rules'), rule)
      await turn('personal', { expectOpen: false })
    }
  } finally {
    rmSync(home, REMOVE)
  }
}
