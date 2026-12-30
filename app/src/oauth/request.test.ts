import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerRequest, openRequest, type Choice, type ConsentEnv } from './request.ts'

type Answer = Awaited<ReturnType<ConsentEnv['ask']>>

const ASK = 'Ab0_-'.padEnd(43, 'x')
const OTHER = 'Zz9_-'.padEnd(43, 'y')
const ASKED = '?client_id=app_1&state=a%20b'
const BACK = 'https://agent.example.com/callback?code=one&state=a'
const CHOICE: Choice = { workspace: 'acct_1', level: 'act', projects: 'all', repositories: 'all' }
const REQUEST = { app: 'Agent', returnsTo: 'https://agent.example.com', level: 'act', email: 'mai@kestrel.example', workspace: 'acct_1', workspaces: [{ id: 'acct_1', name: 'Kestrel', slug: 'kestrel', isOpen: true }], projects: [], repositories: [] }
const yes = (data: unknown): Answer => ({ ok: true, data })
const no = (status: number, code: string, message = 'Said by the server.'): Answer => ({ ok: false, status, code, message })
const loginFor = (ask: string) => '/login?next=' + encodeURIComponent('/oauth/authorize?ask=' + ask)

function pageAt(search: string, answers: Partial<Record<'ask' | 'open' | 'answer', Answer>> = {}, kept: Map<string, string> | null = new Map()) {
  const seen: unknown[][] = []
  const tell = (name: 'ask' | 'open' | 'answer', given: Answer) => async (...said: unknown[]) => {
    seen.push([name, ...said])
    return answers[name] ?? given
  }
  const env: ConsentEnv = {
    ask: tell('ask', yes({ ask: ASK })),
    open: tell('open', yes(REQUEST)),
    answer: tell('answer', yes({ to: BACK })),
    search: () => search,
    show: path => void seen.push(['show', path]),
    leave: address => void seen.push(['leave', address]),
    settled: () => ({ isSettled: () => true, stop: () => {} }),
    storage: () => {
      if (!kept) throw new Error('The browser keeps nothing.')
      return { getItem: key => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) }
    },
  }
  return { env, seen, left: () => seen.filter(([name]) => name === 'leave').map(([, address]) => address) }
}

test('the first opening hands the whole question to the server once, and the address then names only the request', async () => {
  const page = pageAt(ASKED)
  assert.deepEqual(await openRequest(page.env), { state: 'open', ask: ASK, request: REQUEST })
  assert.deepEqual(page.seen, [['ask', ASKED], ['show', `/oauth/authorize?ask=${ASK}`], ['open', ASK, undefined]])
  const again = pageAt(`?ask=${ASK}`)
  assert.equal((await openRequest(again.env)).state, 'open')
  assert.deepEqual(again.seen, [['open', ASK, undefined]])
})

test('a person is sent to log in once for one request, and reads what to do when that did not help', async () => {
  for (const refusal of [no(401, 'unauthenticated'), no(409, 'workspace_missing')]) {
    const kept = new Map<string, string>()
    const first = pageAt(ASKED, { open: refusal }, kept)
    await openRequest(first.env)
    assert.deepEqual(first.left(), [loginFor(ASK)])
    const second = pageAt(`?ask=${ASK}`, { open: refusal }, kept)
    assert.deepEqual([await openRequest(second.env), second.left()], [{ state: 'signed-out' }, []])
    const other = pageAt(`?ask=${OTHER}`, { open: refusal }, kept)
    await openRequest(other.env)
    assert.deepEqual(other.left(), [loginFor(OTHER)])
    const answered = pageAt('', { answer: refusal }, kept)
    assert.deepEqual([await answerRequest(answered.env, ASK, CHOICE), answered.left()], [{ state: 'signed-out' }, []])
  }
  const forgetful = pageAt(`?ask=${ASK}`, { open: no(401, 'unauthenticated') }, null)
  assert.deepEqual([await openRequest(forgetful.env), forgetful.left()], [{ state: 'signed-out' }, []])
})

test('an unknown app stays on the page, and a fault the server sends back to the app leaves at once', async () => {
  const unknown = pageAt(ASKED, { ask: no(400, 'unknown_app') })
  assert.deepEqual(await openRequest(unknown.env), { state: 'refused', code: 'unknown_app', message: 'Said by the server.' })
  assert.deepEqual(unknown.seen, [['ask', ASKED]])
  const faulty = pageAt(ASKED, { ask: yes({ to: BACK }) })
  assert.deepEqual([await openRequest(faulty.env), faulty.seen], [{ state: 'left', as: 'faulty' }, [['ask', ASKED], ['leave', BACK]]])
})

test('an answer leaves for the address the server gave, and a refused one never leaves', async () => {
  for (const [choice, as] of [[CHOICE, 'allowed'], [null, 'denied']] as const) {
    const page = pageAt('')
    assert.deepEqual(await answerRequest(page.env, ASK, choice), { state: 'left', as })
    assert.deepEqual(page.seen, [['answer', ASK, choice], ['leave', BACK]])
  }
  for (const code of ['ask_answered', 'choice_gone', 'ask_gone']) {
    const page = pageAt('', { answer: no(409, code) })
    assert.deepEqual([await answerRequest(page.env, ASK, CHOICE), page.left()], [{ state: 'refused', code, message: 'Said by the server.' }, []])
  }
})

test('a server that cannot be reached, is busy or fails can be tried again', async () => {
  for (const given of [{ ok: false, status: 0, code: 'network', message: '' } as const, no(503, 'busy'), no(500, 'internal'), no(502, 'unknown', '')]) {
    const page = pageAt(ASKED, { ask: given })
    assert.deepEqual([await openRequest(page.env), page.left()], [{ state: 'unreachable' }, []])
  }
})
