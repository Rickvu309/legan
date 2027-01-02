import type { AgentId, SourceAnswer, SourceComputer, SourcePick, SourcePlace } from '../../../../shared/index.ts'
import { AGENT_IDS, isAgent, listed, nameOf } from '../../platform/agents/agentList.ts'
import type { AccountId, Platform, Queryable, RunId } from '../../platform/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunsHandle, StartInput } from '../runs/index.ts'
import { time } from './choiceRules.ts'
import { FOR_SUBAGENTS, type ForWork } from './forWork.ts'
import { quoted } from './names.ts'
import { NotStarted, type OtherAi } from './refused.ts'
import type { Setting } from './setting.ts'

export type Usual = Setting & { machine?: string }
export type AskedAi = { agent?: AgentId; source?: string; model?: string; machine?: string }
export type ChosenAi = { source: string; account?: string; mark: Mark; model: string | null; modelChosen?: true; agent: AgentId; machine?: string; note?: string }
type Mark = NonNullable<StartInput['mark']>
type Main = Pick<NonNullable<Awaited<ReturnType<RunsHandle['chats']['asker']>>>, 'source' | 'account' | 'mark'>
type For = { carries: readonly RunId[]; main: Main; usual: Usual; session: string | null; message: string; person?: AccountId }
type Deps = { platform: Pick<Platform, 'clock' | 'db'>; machines: Pick<MachinesHandle, 'list' | 'signIns' | 'sources' | 'costsMoney' | 'hubs' | 'addresses' | 'fullUntil'>; runs: Pick<RunsHandle, 'resolve' | 'chats'>; work?: ForWork }
type Place = SourcePlace & { costs: boolean }
type About = Pick<For, 'main' | 'usual' | 'message' | 'session'>
export type Known = { places: readonly Place[]; named: readonly Place[]; computers: readonly SourceComputer[] }

const OFF: ReadonlySet<SourcePlace['state']> = new Set(['disconnected', 'source_off', 'sources_off'])
const ASKS_FOR_ANOTHER: ReadonlySet<string> = new Set(['turned_off', 'only_named', 'costs', 'plan_limit', 'not_ready', 'not_held'])

const isOff = ({ off, state }: SourcePlace): boolean => !!off || OFF.has(state)
const at = ({ source, own }: SourcePlace, key: string): boolean => source === key || own === key

const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
const plain = (value: string): string => ` ${(value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `
const holdsWords = (text: string, name: string): boolean => plain(name).trim() !== '' && plain(text).includes(plain(name))

export function isNamed(own: string, { agent, model }: AskedAi, label: string | null = null): boolean {
  const said = wordsOf(own)
  if (agent && isAgent(agent) && (said.has(agent) || holdsWords(own, nameOf(agent)))) return true
  if (label && holdsWords(own, label)) return true
  return !!model && (holdsWords(own, model) || [...wordsOf(model)].some(word => /^\p{L}{4,}$/u.test(word) && !isAgent(word) && said.has(word)))
}

const isIn = (keys: readonly (string | null | undefined)[], place: SourcePlace): boolean => keys.some(key => !!key && at(place, key))
const isMain = ({ source, account }: Main, place: SourcePlace): boolean => isIn([source], place) && (account ?? undefined) === place.account
const isAllowed = ({ main, usual }: Pick<About, 'main' | 'usual'>, place: SourcePlace): boolean => isMain(main, place) || isIn([usual.source], place)
const isOnFor = (place: Place, about: About): boolean => !isOff(place) && !isIn(about.usual.not, place) && (!place.costs || isAllowed(about, place))
const othersOn = (places: readonly Place[], { agent, source }: Place, about: About): Place[] => places.filter(place => place.agent === agent && place.source !== source && isOnFor(place, about))

const isGeneral = (label: string, agent: AgentId): boolean => [nameOf(agent), listed(agent)?.planSignIn.label ?? ''].some(general => holdsWords(general, label))

function staysOff(places: readonly Place[], account: Place, about: About, model: string | null): boolean {
  if (!places.some(place => place.source === account.source && isIn(about.usual.not, place))) return false
  const { agent, label } = account
  const others = othersOn(places, account, about)
  if (!others.length) return !isNamed(about.message, { agent, ...(model && { model }) }, label)
  const own = about.message
  return !holdsWords(own, label) || isGeneral(label, agent) || others.some(other => holdsWords(other.label, label) && holdsWords(own, other.label))
}

const isPickedBy = ({ main: { mark }, usual }: About, source: string, account: string | null): boolean =>
  (source === usual.source && !account) || (source === mark.picked?.source && (account ?? undefined) === mark.picked.account)

function markFor({ source, hubAccount, pickedAccount, brought }: NonNullable<SourceAnswer['chosen']> & { source: string }, { main }: About): Mark {
  if (pickedAccount) return { picked: { source, ...(hubAccount && { account: hubAccount }) } }
  return source === main.source && (hubAccount ?? null) === main.account ? main.mark : brought ? { brought } : {}
}

const pickOf = ({ agent, source, account, pickedAccount, model, machine }: AskedAi & { account?: string; pickedAccount?: true }, own = ''): SourcePick | null => {
  const more = { ...(model && { model, ...(!isNamed(own, { model }) && { usualModel: true as const }) }), ...(machine && { machine }) }
  return source ? { source, ...(account && { account }), ...(pickedAccount && { pickedAccount }), ...more } : agent ? { agent, ...more } : null
}

function isTheChoice(places: readonly Place[], own: AskedAi, usual: Setting, { source, agent, model }: ChosenAi): boolean {
  if (own.model && own.model !== model) return false
  const taken = places.filter(place => at(place, source))
  if (own.source) return taken.some(place => at(place, own.source ?? ''))
  return own.agent === agent && !(usual.source && taken.some(place => place.custom))
}

function leftOut(places: readonly Place[], own: AskedAi, about: About, many: string): string {
  const wanted = places.filter(place => (own.source ? at(place, own.source) : place.agent === own.agent && !place.custom))
  const isClosed = wanted.length > 0 && wanted.every(place => place.costs && !isAllowed(about, place))
  return `The person’s default for ${many} was used, not the AI you chose. To use ${isClosed ? `the one you chose, the person has to make it the default for ${many} in Router` : 'another one, the person has to name it in the request'}.`
}

const AWAY = { offline: 'is offline', paused: 'is paused in Legan' } as const

function checkComputer(computers: readonly SourceComputer[], machine: string | undefined, one: string): void {
  if (!machine) return
  const computer = computers.find(({ id }) => id === machine)
  if (!computer) throw new NotStarted({ ok: false, reason: 'unknown_computer', text: 'The person has no computer with that id. Name one of their own computers, or leave the computer out.' })
  if (computer.state !== 'ready') throw new NotStarted({ ok: false, reason: 'not_ready', text: `${quoted(computer.name)} ${AWAY[computer.state]}, so no ${one} can start there now. Name another computer, or leave the computer out.` })
}

const turnedOff = (name: string, one: string) => new NotStarted({ ok: false, reason: 'turned_off', text: `${name} is turned off in Legan, so no ${one} can use it. The person can turn it on in Router. Until then, choose another AI.` })

export function createAi({ platform, machines, runs, work = FOR_SUBAGENTS }: Deps) {
  const { ask: kind, one, many } = work

  async function known(q: Queryable, accountId: AccountId): Promise<Known> {
    const computers = await machines.list(accountId, q)
    const signIns = await machines.signIns(q, accountId)
    const own = machines.sources(computers, signIns)
    const hubs = await machines.hubs.all(q, accountId, computers)
    const withCosts = (places: readonly SourcePlace[]): Place[] => places.filter(({ owner }) => owner === accountId).map(place => ({ ...place, costs: machines.costsMoney(place, signIns) }))
    return { computers: own.computers.filter(({ owner }) => owner === accountId), places: withCosts([...own.places, ...hubs.places, ...await machines.addresses.places(q, accountId, computers)]), named: withCosts(hubs.accounts) }
  }

  async function check(q: Queryable, accountId: AccountId, { source, account, model, machine }: Pick<ChosenAi, 'source' | 'account' | 'model' | 'machine'>, about: About, facts?: Known): Promise<void> {
    const { places, named, computers } = facts ?? await known(q, accountId)
    checkComputer(computers, machine, one)
    const found = (account ? named.filter(place => place.account === account) : places).filter(place => at(place, source) && (!machine || place.machine === machine))
    const [first] = found
    if (!first) throw new NotStarted({ ok: false, reason: 'not_ready', text: 'That AI account isn’t on any of the person’s computers now. Choose another AI.' })
    const name = first.custom || first.guest ? quoted(first.label) : `The ${nameOf(first.agent)} account of the person`
    if (found.every(isOff)) throw turnedOff(name, one)
    if (staysOff(places, first, about, model)) throw new NotStarted({ ok: false, reason: 'only_named', text: `${name} is turned off for ${many}, so one uses it only when the person’s own message names it. The person can turn it on in Settings, or choose another default for ${many} in Router. Until then, choose another AI.` })
    const allowed = found.some(place => isAllowed(about, place))
    if (found.some(place => place.costs) && !allowed) {
      const why = first.guest ? 'belongs to another person' : 'may cost money for each use'
      throw new NotStarted({ ok: false, reason: 'costs', text: `${name} ${why}, so a ${one} uses it only when it is the default for ${many}${kind.kind === 'chat' ? ' or this chat runs on it' : ''}. The person can make it the default for ${many} in Router. Until then, choose another AI.` })
    }
    const now = platform.clock.now()
    const next = await runs.chats.nextModel(q, accountId, about.session, { source, model })
    const until = (await machines.fullUntil(q, accountId, { source, model: next }, now))?.toISOString() ?? (await runs.chats.limit(q, accountId, source, next, now))?.resetsAt
    if (until) throw new NotStarted({ ok: false, reason: 'plan_limit', until, text: `${name} is at its plan limit until ${time(until)}. Choose another AI, or ask again after that time.` })
  }

  async function checkAsked(q: Queryable, accountId: AccountId, { source, model, bound }: { source: string | null; model: string | null; bound: { account?: string } | null }, { main, usual, isNamed: named }: Pick<About, 'main' | 'usual'> & { isNamed: boolean }): Promise<void> {
    if (!source) return
    await checkCosts(q, accountId, { source, account: bound?.account ?? null }, { main, usual, isNamed: named })
    const now = platform.clock.now()
    const until = (await machines.fullUntil(q, accountId, { source, model }, now))?.toISOString() ?? (await runs.chats.limit(q, accountId, source, model, now))?.resetsAt
    if (until) throw new NotStarted({ ok: false, reason: 'plan_limit', until, text: `The AI of that chat is at its plan limit until ${time(until)}, so it can’t answer now. Read the chat with read_chat instead.` })
  }

  async function checkCosts(q: Queryable, accountId: AccountId, { source, account }: { source: string | null; account: string | null }, { main, usual, isNamed: named }: Pick<About, 'main' | 'usual'> & { isNamed: boolean }): Promise<void> {
    if (!source) return
    const facts = await known(q, accountId)
    const found = (account ? facts.named.filter(place => place.account === account) : facts.places).filter(place => at(place, source))
    const [first] = found
    if (first && found.some(place => place.costs) && !named && !found.some(place => isAllowed({ main, usual }, place))) {
      const why = first.guest ? 'belongs to another person' : 'may cost money for each use'
      throw new NotStarted({ ok: false, reason: 'costs', text: `That chat runs on ${quoted(first.label)}, which ${why}, so you can write to it only when the person names that chat with @ in this request. Read it with read_chat instead.` })
    }
  }

  async function insteadOf(accountId: AccountId, { agent, source, model }: { agent: AgentId; source: string | null; model: string | null }, asked: AskedAi, about: For, facts: Known): Promise<ChosenAi | null> {
    const accounts = facts.places.filter(place => (source ? at(place, source) : place.agent === agent && isIn(about.usual.not, place)))
    const [account] = accounts
    if (!account || !accounts.every(place => staysOff(facts.places, place, about, model))) return null
    const ready = othersOn(facts.places, account, about).filter(place => place.state === 'ready' && place.on && (!asked.machine || place.machine === asked.machine))
    for (const other of new Set(ready.map(place => place.source))) {
      try {
        return await look(accountId, { source: other, ...(asked.model && { model: asked.model }), ...(asked.machine && { machine: asked.machine }) }, about, facts)
      } catch (error) {
        if (!(error instanceof NotStarted)) throw error
      }
    }
    return null
  }

  async function look(accountId: AccountId, asked: AskedAi | null, about: For, facts: Known): Promise<ChosenAi> {
    const machine = asked?.machine
    checkComputer(facts.computers, machine, one)
    const places = machine ? facts.places.filter(place => place.machine === machine) : facts.places
    const account = asked?.source && asked.source === about.main.source && asked.source !== about.usual.source ? about.main.account : null
    const pick = asked && pickOf({ ...asked, ...(account && { account }), ...(asked.source && isPickedBy(about, asked.source, account) && { pickedAccount: true }) }, about.message)
    const ask = { ...kind, sessionId: about.session, carries: about.carries, pick }
    const { chosen, waiting, refused: no } = await runs.resolve(accountId, ask, { person: about.person ?? accountId })
    const instead = asked && pick?.agent && chosen ? await insteadOf(accountId, { agent: pick.agent, source: chosen.source, model: chosen.model }, asked, about, facts) : null
    if (instead) return instead
    const meant = pick ? places.filter(place => (pick.source ? at(place, pick.source) : place.agent === pick.agent)) : places.filter(place => chosen?.source ? at(place, chosen.source) : place.agent === chosen?.agent)
    const name = pick?.agent ? nameOf(pick.agent) : meant[0] ? quoted(meant[0].label) : 'That AI'
    if (meant.length && meant.every(isOff)) throw turnedOff(name, one)
    if (no) throw new NotStarted({ ok: false, reason: no.reason, text: no.text })
    if (waiting?.cause === 'hub_limit') throw new NotStarted({ ok: false, reason: 'plan_limit', text: `The limit of ${name} is reached for now. Choose another AI.` })
    if (waiting?.cause === 'chosen_not_ready' && pick?.model && !pick.usualModel && meant.some(({ state }) => state === 'ready')) throw new NotStarted({ ok: false, reason: 'not_ready', text: `The person named the model “${pick.model}”, and ${name} doesn’t have that model now. Ask the person which other model to use.` })
    if (!chosen?.agent || !chosen.source || waiting) throw new NotStarted({ ok: false, reason: 'not_ready', text: `${chosen?.agent ? nameOf(chosen.agent) : name} isn’t ready on ${machine ? 'that computer' : 'any computer of the person'} now. Choose another AI. The person can see why in Router.` })
    if (!pick && !about.session && about.carries.length) {
      const usually = (await runs.resolve(accountId, { ...ask, carries: [] }, { person: about.person ?? accountId })).chosen?.agent
      if (usually && usually !== chosen.agent) throw new NotStarted({ ok: false, reason: 'not_held', text: `The usual AI of the person, ${nameOf(usually)}, can’t take text that came from someone else, and this chat holds such text. Choose another AI.` })
    }
    const found = { source: chosen.source, ...(chosen.hubAccount && { account: chosen.hubAccount }), mark: { ...markFor({ ...chosen, source: chosen.source }, about), ...(chosen.modelChosen && chosen.model && { named: { source: chosen.source, model: chosen.model } }) }, model: chosen.model, ...(chosen.modelChosen && { modelChosen: true as const }), agent: chosen.agent, ...(machine && { machine }) }
    await check(platform.db, accountId, found, about, facts)
    return found
  }

  async function lookAt(accountId: AccountId, asked: AskedAi | null, about: For, facts: Known): Promise<ChosenAi> {
    if (!asked?.machine || pickOf(asked)) return look(accountId, asked, about, facts)
    const usually = (await runs.resolve(accountId, { ...kind, sessionId: about.session, carries: [], pick: null }, { person: about.person ?? accountId })).chosen?.agent
    let first: NotStarted | null = null
    for (const agent of new Set([...(usually ? [usually] : []), ...AGENT_IDS])) {
      try {
        const found = await look(accountId, { ...asked, agent }, about, facts)
        return { ...found, ...(usually && first && { note: `${nameOf(usually)}, the usual AI of the person, can’t work there now: ${first.answer.text}` }) }
      } catch (error) {
        if (!(error instanceof NotStarted)) throw error
        first ??= error
      }
    }
    throw first
  }

  async function others(accountId: AccountId, about: For, facts: Known): Promise<OtherAi[]> {
    const ready = [...new Map(facts.places.filter(place => place.state === 'ready' && place.on && !isOff(place)).map(place => [place.source, place])).values()]
    const able = await Promise.all(ready.map(({ source }) => look(accountId, { source }, { ...about, session: null }, facts).then(() => true, (error: unknown) => {
      if (error instanceof NotStarted) return false
      throw error
    })))
    return ready.filter((_, i) => able[i]).map(({ agent, source, label }) => ({ agent, name: nameOf(agent), source, label }))
  }

  async function choose(accountId: AccountId, asked: AskedAi | null, about: For, facts: Known): Promise<ChosenAi> {
    const own = asked && (pickOf(asked) || asked.machine) ? asked : null
    const label = own?.source ? facts.places.find(place => at(place, own.source ?? '')) : undefined
    const named = !!own && isNamed(about.message, { ...own, ...(label && { agent: label.agent }) }, label?.label)
    const usual = pickOf(about.usual) ? { ...about.usual, ...(own?.machine && { machine: own.machine }) } : null
    const first = named ? own : own ? usual ?? own : about.session ? null : usual
    try {
      const found = await lookAt(accountId, first, about, facts)
      return first === usual && own && pickOf(own) && !isTheChoice(facts.places, own, about.usual, found) ? { ...found, note: leftOut(facts.places, own, about, many) } : found
    } catch (error) {
      if (!(error instanceof NotStarted)) throw error
      const because = first && first === usual ? `The default for ${many} can’t work now: ${error.answer.text}` : null
      if (because && own) {
        const found = await lookAt(accountId, own, about, facts).catch((other: unknown) => {
          if (other instanceof NotStarted) return other
          throw other
        })
        if (!(found instanceof NotStarted)) return { ...found, note: because }
        error.answer.text = `${because} Your own choice can’t either: ${found.answer.text}`
      } else if (because) error.answer.text = because
      throw new NotStarted({ ...error.answer, ...(ASKS_FOR_ANOTHER.has(error.answer.reason) && { choices: await others(accountId, about, facts) }) })
    }
  }

  return { known, choose, check, checkAsked, checkCosts }
}

export type Ai = ReturnType<typeof createAi>
