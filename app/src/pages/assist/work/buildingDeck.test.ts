import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { AgentRun, AgentSession, Computer, Doc } from '../../../../../shared/index.ts'
import { api } from '../../../lib/remote/index.ts'
import { update } from '../../../lib/store.ts'
import { useBuildingDeck } from './buildingDeck.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const NO_DOCS: Doc[] = []
const studio = { id: 'studio', name: 'Studio Mac', status: 'offline' } as Computer

async function openDeck(t: TestContext, run: string) {
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, visibilityState: 'visible', activeElement: null, body: null }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...listen, document, HTMLIFrameElement: class {} } })
  t.mock.method(api(), 'request', async () => ({ rev: 1, slides: [{ title: 'Paper lids', ready: true }] }))
  const record = (changes: Partial<AgentRun>) => update(s => ({ agentRuns: s.agentRuns!.map(one => ({ ...one, ...changes })) }))
  update({ remote: { status: 'live' }, computers: [studio], agentRuns: [{ id: run, session: 'chat', state: 'running', agent: 'claude', machine: 'studio', events: 0 } as AgentRun] })
  const session = (state: 'running' | 'lost') => ({ id: 'chat', activities: [], runs: [{ id: run, state, agent: 'claude' }] }) as unknown as AgentSession
  const count = { run, steps: 1 }
  const seen = { drawn: 0, note: undefined as string | undefined }
  function Page({ shown }: { shown: AgentSession }) {
    seen.drawn++
    seen.note = useBuildingDeck(shown, count, undefined, NO_DOCS).building?.note
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  t.after(() => {
    act(() => root.unmount())
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  })
  const draw = (state: 'running' | 'lost') => act(async () => root.render(createElement(Page, { shown: session(state) })))
  await draw('running')
  return { seen, draw, record: (changes: Partial<AgentRun>) => act(() => record(changes)), computers: (computers: Computer[]) => act(() => update({ computers })) }
}

test('a page with a deck in the making is not drawn again when new text arrives or a computer reports', async t => {
  const { seen, record, computers } = await openDeck(t, 'run-text')
  const before = seen.drawn
  record({ events: 1 })
  record({ events: 2 })
  computers([{ ...studio, status: 'online', lastSeenAt: '2027-01-05T09:00:00.000Z' }])
  assert.equal(seen.drawn, before)
})

test('the open page of a deck says that the slides aren’t saved once its lost computer is removed', async t => {
  const { seen, draw, computers } = await openDeck(t, 'run-lost')
  await draw('lost')
  assert.equal(seen.note, 'Legan lost contact with the computer making this deck. It goes on when the computer is back.')
  computers([])
  assert.equal(seen.note, 'Legan lost contact with the computer making this deck. These slides aren’t saved.')
})
