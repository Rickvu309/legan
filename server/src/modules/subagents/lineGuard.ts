import { nameOf } from '../../platform/agents/agentList.ts'
import { HttpError, type Platform } from '../../platform/index.ts'
import type { FactoryHandle } from '../factory/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { createAi, type Known } from './ai.ts'
import { buildStore } from './buildStore.ts'
import { time } from './choiceRules.ts'
import { forBuilds } from './forWork.ts'
import { whyNot } from './mayWrite.ts'
import { NotStarted, type RefusedStart } from './refused.ts'
import { buildSettingOf } from './setting.ts'
import type { Store } from './store.ts'

type Guard = Parameters<FactoryHandle['builds']['fromLine']>[0]
type Place = Known['places'][number]

const OFF = { reason: 'subagents_off', text: 'Sub-agents are turned off, so Legan didn’t build this for the chat. Press Build to build it.' }

const nameFor = (place: Place | undefined): string => (place ? `${nameOf(place.agent)} (${place.label})` : 'The AI chosen for this')

const FINAL: Partial<Record<string, (name: string, place: Place | undefined) => string>> = {
  costs: (name, place) => `${name} ${place?.guest ? 'belongs to another person' : 'costs money'} and is no longer the default for builds, so this was not built. Press Build to build it.`,
  turned_off: name => `${name} is turned off in Legan, so this was not built. Turn it on in Router, or press Build and choose another AI.`,
  only_named: name => `${name} is turned off for builds, so this was not built. Press Build to build it.`,
}

const notYet = ({ reason, until }: RefusedStart, name: string): HttpError =>
  new HttpError(409, reason, until ? `${name} is at its plan limit until ${time(until)}.` : `${name} isn’t ready on the computer that builds this.`)

export function createLineGuard({ platform, store, records, machines, runs }: { platform: Pick<Platform, 'db' | 'clock'>; store: Pick<Store, 'on' | 'latest'>; records: Pick<WorkspaceHandle, 'get'>; machines: MachinesHandle; runs: RunsHandle }): Guard {
  return async (tx, { workspace: accountId, person, press, repository, pick }) => {
    const row = await buildStore.at(tx, accountId, press)
    if (!row || await runs.chats.wasStopped(tx, accountId, row.mainRun, person)) return 'waits'
    const why = await whyNot(tx, { records, runs, store }, { accountId, main: row.mainSession, person })
    if (why === 'chat_closed') return 'waits'
    if (why) return OFF
    const ai = createAi({ platform, machines, runs, work: forBuilds(repository) })
    const facts = await ai.known(tx, accountId)
    const place = facts.places.find(one => one.source === pick.source || one.own === pick.source)
    const name = nameFor(place)
    if (!pick.source) throw notYet({ ok: false, reason: 'not_ready', text: '' }, name)
    const { source, account, model, machine } = pick
    const message = (await runs.chats.ownWords(tx, accountId, person, { run: row.requestRun })).join('\n')
    const usual = await buildSettingOf(records, accountId, { tx })
    if (!usual) return OFF
    try {
      await ai.check(tx, accountId, { source, model: model ?? null, ...(account && { account }), ...(machine && { machine }) }, { main: { source: null, account: null, mark: {} }, usual, message, session: null }, facts)
      return null
    } catch (error) {
      if (!(error instanceof NotStarted)) throw error
      const words = FINAL[error.answer.reason]
      if (!words) throw notYet(error.answer, name)
      return { reason: error.answer.reason, text: words(name, place) }
    }
  }
}
