import type { AgentId } from '../../../../shared/index.ts'
import { AGENT_IDS, listed, nameOf } from '../../platform/agents/agentList.ts'
import { AT_THE_COMPUTER, isOfTheAgent, OF_THE_AGENT, whyNot, type Access } from './choiceRules.ts'
import { whatItIs, type Choices } from './computersText.ts'
import { agentNamed, quoted, sameName, uniqueNames } from './names.ts'

export type WantedAi = { agent?: string | undefined; model?: string | undefined; computer?: string | undefined }
export type Pick = { agent?: AgentId; source?: string; model?: string; machine?: string }
export type Found = { pick: Pick; note: string | null } | { refused: string }

type Computer = Choices[number]
type Choice = Computer['agents'][number]
type Place = { choice: Choice; computer: Computer; at: string }

const SHOWN = 8
const ACCOUNT = /\s+account$/i

const said = (text: string): string => JSON.stringify(text)
const inWords = (parts: readonly string[], word = 'and'): string => [parts.slice(0, -1).join(', '), ...parts.slice(-1)].filter(Boolean).join(` ${word} `)
const some = (parts: readonly string[]): string => inWords(parts.length > SHOWN ? [...parts.slice(0, SHOWN), `${parts.length - SHOWN} more`] : parts)
const once = <T>(list: readonly T[]): T[] => [...new Set(list)]
const isOwn = ({ kind }: Choice): boolean => kind !== 'account'
const wayOf = (choice: Choice): string => (isOwn(choice) ? whatItIs(choice) : nameOf(choice.agent))
const isAddress = ({ kind }: Choice): boolean => kind === 'key' || kind === 'local'

export function modelOf(choice: Choice, asked: string): string | null {
  const names = choice.models.length ? choice.models : isAddress(choice) ? [] : listed(choice.agent)?.usualModels ?? []
  return names.find(name => name.toLowerCase() === asked.toLowerCase()) ?? null
}

const mayHave = (choice: Choice): boolean => !isAddress(choice) && !choice.models.length

function likeIt(asked: string, places: readonly Place[], access?: Access | null): string[] {
  const words = asked.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 2)
  const all = once(places.filter(({ choice }) => access === undefined || (access && !whyNot(choice, access))).flatMap(({ choice }) => choice.models.length ? choice.models : listed(choice.agent)?.usualModels ?? []))
  return all.map(name => ({ name, fits: words.filter(word => name.toLowerCase().includes(word)).length })).filter(({ fits }) => fits > 0).toSorted((a, b) => b.fits - a.fits).slice(0, 5).map(({ name }) => name)
}

function computerFor(all: Choices, names: ReadonlyMap<string, string>, asked: string): Computer | { refused: string } {
  const nameAt = ({ id }: Computer) => quoted(names.get(id) ?? '')
  const found = all.find(({ id }) => sameName(names.get(id) ?? '', asked))
  if (!found) {
    const twins = all.filter(({ name }) => sameName(name, asked))
    if (twins.length) return { refused: `${said(asked)} fits ${twins.length} computers. Name one of them: ${some(twins.map(nameAt))}.` }
    return { refused: `The person has no computer named ${said(asked)}. Their computers: ${some(all.map(nameAt))}.` }
  }
  if (found.state === 'offline') return { refused: `${nameAt(found)} is offline. Leave the computer out and Legan takes one that is on, or ask the person to turn it on.` }
  if (found.state === 'paused') return { refused: `${nameAt(found)} is paused. Leave the computer out, or ask the person to resume it in Router.` }
  return found
}

function thingsNamed(everywhere: readonly Place[], asked: string) {
  const plain = asked.replace(ACCOUNT, '')
  const program = agentNamed(plain)
  const addresses = program !== null && plain !== asked ? [] : everywhere.filter(({ choice }) => isOwn(choice) && ((choice.name !== null && isAddress(choice) && sameName(choice.name, asked)) || sameName(whatItIs(choice), asked)))
  const things = [
    ...(program ? [{ is: `the agent ${nameOf(program)}`, give: `${said(`${nameOf(program)} account`)} as agent` }] : []),
    ...once(addresses.map(({ choice }) => whatItIs(choice))).map(kind => ({ is: kind, give: `${said(kind.replace(/[“”]/g, ''))} as agent` })),
  ]
  return { program, isAccount: program !== null && plain !== asked, addresses, things }
}

const oneOf = (things: readonly { is: string; give: string }[]): string => `Give one of these: ${things.map(({ is, give }) => `${give} for ${is}`).join('; ')}.`

function notAModel(everywhere: readonly Place[], asked: string): string | null {
  const { things } = thingsNamed(everywhere, asked)
  if (!things.length) return null
  if (things.length === 1) return `${said(asked)} is ${things[0]!.is}, not a model. Give it as agent, and leave the model out.`
  return `${said(asked)} is not a model, and fits more than one thing. Leave the model out. ${oneOf(things)}`
}

export function findAi(all: Choices, { agent: askedAgent, model: askedModel, computer: askedComputer }: WantedAi, access?: Access | null, lists = 'list_computers'): Found {
  if (askedAgent === undefined && askedModel === undefined && askedComputer === undefined) return { pick: {}, note: null }
  if (!all.length) return { refused: 'The person has no computer connected to Legan. They can connect one in Router.' }
  const names = uniqueNames(all)
  const computer = askedComputer === undefined ? null : computerFor(all, names, askedComputer)
  if (computer && 'refused' in computer) return computer
  const machine = computer ? { machine: computer.id } : {}
  const everywhere = all.flatMap(one => one.agents.map((choice): Place => ({ choice, computer: one, at: quoted(names.get(one.id) ?? '') })))
  let places = everywhere

  let program: AgentId | null = null
  if (askedAgent !== undefined) {
    const named = thingsNamed(everywhere, askedAgent)
    const { addresses } = named
    program = named.program
    const models = named.isAccount ? [] : everywhere.filter(({ choice }) => modelOf(choice, askedAgent) !== null)
    const things = [
      ...named.things,
      ...once(models.map(({ choice }) => wayOf(choice))).map(way => ({ is: `a model of ${way}`, give: `${said(askedAgent)} as model and ${said(way.replace(/[“”]/g, ''))} as agent` })),
    ]
    if (things.length > 1 && (program !== null || addresses.length)) return { refused: `${said(askedAgent)} fits more than one thing. ${oneOf(things)}` }
    if (program === null && !addresses.length) {
      if (models.length) return { refused: `${said(askedAgent)} is a model of ${some(once(models.map(({ choice }) => wayOf(choice))))}, not an agent. Give it as model.` }
      return { refused: `Legan knows no agent named ${said(askedAgent)}. It knows ${AGENT_IDS.map(nameOf).join(', ')}.` }
    }
    places = program ? everywhere.filter(({ choice }) => choice.agent === program && !isOwn(choice)) : addresses
  }

  if (askedModel !== undefined) {
    const having = places.filter(({ choice }) => modelOf(choice, askedModel) !== null)
    const open = askedAgent === undefined ? [] : places.filter(({ choice }) => mayHave(choice))
    const elsewhere = everywhere.filter(({ choice }) => modelOf(choice, askedModel) !== null)
    if (!having.length && elsewhere.length && askedAgent !== undefined) return { refused: `${said(askedModel)} is a model of ${some(once(elsewhere.map(({ choice }) => wayOf(choice))))}, not of ${program ? nameOf(program) : said(askedAgent)}. Name that one, or leave the model out.` }
    const other = having.length || open.some(({ choice }) => choice.state === 'ready') ? null : notAModel(everywhere, askedModel)
    if (other) return { refused: other }
    if (!having.length && !open.length) {
      const near = likeIt(askedModel, places, access)
      return { refused: `None of the person’s computers has a model named ${said(askedModel)}${program ? ` for ${nameOf(program)}` : ''}. ${near.length ? `Names like it: ${near.join(', ')}. ` : ''}Call ${lists} for all of them.` }
    }
    places = having.length ? having : open
    const ways = once(places.map(({ choice }) => wayOf(choice)))
    if (ways.length > 1) return { refused: `${said(askedModel)} is a model of ${inWords(ways)}. Say which one you mean, as agent: ${ways.map(way => said(way.replace(/[“”]/g, ''))).join(' or ')}.` }
  }

  if (askedAgent === undefined && askedModel === undefined) return { pick: machine, note: null }
  if (!places.length && program) return { refused: `${nameOf(program)} is on none of the person’s computers. Choose another agent.` }
  const here = computer ? places.filter(place => place.computer.id === computer.id) : places
  const name = places[0] ? wayOf(places[0].choice) : ''
  const ready = places.filter(({ choice }) => choice.state === 'ready')
  const goodPlaces = once(ready.map(({ at }) => at))
  const orThere = goodPlaces.length ? ` It is ready on ${some(goodPlaces)}. Name ${goodPlaces.length === 1 ? 'that one' : 'one of them'}, or leave the computer out.` : ' Choose another agent.'
  if (!here.length) return { refused: `${name}${askedModel === undefined ? '' : ` with the model ${said(askedModel)}`} isn’t on ${quoted(names.get(computer?.id ?? '') ?? '')}.${orThere}` }
  const good = here.filter(({ choice }) => choice.state === 'ready')
  if (!good.length) {
    const { choice: { state }, at } = here[0]!
    if (isOfTheAgent(state)) return { refused: `${name} can’t work for this chat, because ${OF_THE_AGENT[state]} Choose another agent.` }
    if (state !== 'ready') return { refused: `${name} can’t work on ${at} now: ${AT_THE_COMPUTER[state]}.${orThere}` }
  }
  const { choice } = good[0]!
  const own = isOwn(choice)
  if (own && new Set(good.map(place => place.choice.source)).size > 1) return { refused: `${name} is on ${some(once(good.map(({ at }) => at)))}. Name the computer too.` }
  const model = askedModel === undefined ? null : modelOf(choice, askedModel) ?? askedModel
  const at = once(good.map(place => place.at))
  const isUntold = model !== null && !isAddress(choice) && modelOf(choice, model) === null
  const note = isUntold ? `${inWords(at)} didn’t tell Legan ${at.length === 1 ? 'its' : 'their'} models, so ${nameOf(choice.agent)} decides whether it has ${quoted(model)}.` : null
  return { pick: { ...(own && choice.source ? { source: choice.source } : { agent: choice.agent }), ...(model && !(isAddress(choice)) && { model }), ...machine }, note }
}
