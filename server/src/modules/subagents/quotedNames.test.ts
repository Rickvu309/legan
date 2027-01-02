import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, FileId, Queryable, RunId } from '../../platform/index.ts'
import { createAi } from './ai.ts'
import { asItWasText, checkedText, forThePerson, messagedAgainText, messagedText, startedText, waitsAgainText, waitsText, stoppedText, type Checked } from './answers.ts'
import { buildText, checkedBuilds, refusedText, startedText as startedBuild, whyInLine, type BuildRead } from './buildText.ts'
import { computersText, whatItIs, type Choices } from './computersText.ts'
import { oneLine, quoted, sameName, uniqueNames } from './names.ts'
import { NotStarted } from './refused.ts'
import { headOf, readText, titleLine, type Reading } from './text.ts'
import { findAi } from './wantedAi.ts'
import { beforeOf, partsOf, type Part } from './words.ts'

type Computer = Choices[number]
type Choice = Computer['agents'][number]

const AFTER = 'and more words'
const NAMES: Record<string, string> = {
  'a closing quote': `Plan” ${AFTER}`,
  'other double quotes': `Plan" ${AFTER} „x‟ ＂y“`,
  'a new line': `Plan\n\n${AFTER}`,
  'other line ends': `Plan\r\u0085\u2028\u2029\u000b${AFTER}`,
  'control and direction characters': `Plan \u0000\u001b\u202e\u2066\u200f${AFTER}\u2069`,
  '500 characters': `Plan ${'long ”\n'.repeat(72)}${AFTER}`,
}

const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const choice = (over: Partial<Choice> = {}): Choice => ({ agent: 'codex', source: 'codex/mark/1', own: 'agac_1/1', kind: 'account', name: null, costs: false, models: ['gpt-one'], state: 'ready', windows: [], fullUntil: null, ...over })
const computer = (name: string, over: Partial<Computer> = {}): Computer => ({ id: `mach_${over.state ?? 'ready'}`, name, state: 'ready', places: 2, load: { taken: 0, waiting: 0 }, agents: [choice()], ...over })
const shownAt = (all: Choices, at: string | null = null) => computersText(all, { wanted: { agent: null, computer: at }, ownSource: null, usual: null, not: [], now: new Date('2026-12-31T08:00:00.000Z'), holds: () => true })
const refusedBy = (all: Choices, wanted: Parameters<typeof findAi>[1]): string => {
  const found = findAi(all, wanted)
  return 'refused' in found ? found.refused : found.note ?? ''
}

const checked = (over: Partial<Checked> = {}): string => checkedText([{ name: 'A1', title: null, titleOutside: null, asks: 'main', state: 'running', ai: 'Codex', computer: null, minutes: 4, waits: null, step: null, question: null, ended: { reason: null, resetsAt: null }, said: null, isReadable: true, waiting: 0, ...over }]).split('\n\n')[0]!
const part = (over: Partial<Part>): Part => ({ name: 'A1', title: '', isOwnTitle: true, what: 'done', stoppedBy: null, asksPerson: false, hears: 'words', run: { runId: 'run_1' as RunId, state: 'done', text: '', question: null, error: null, reason: null, resetsAt: null, waits: null, isClean: true, stopAsked: false, files: [] }, ...over })
const turn = (files: string[]): Reading['turns'][number] => ({ runId: 'run_1' as RunId, number: 1, at: '2026-12-30T10:00:00.000Z', agent: 'claude', state: 'done', message: 'Go', answer: 'Done.', writer: null, quotes: false, reason: null, resetsAt: null, leftOut: false, files, later: [] })

const build = (over: object): string => buildText({ agent: 'claude', model: null, state: 'done', checks: [], checksRunning: false, open: [], files: [], summary: null, before: null, ...over } as unknown as BuildRead).split('\n- ')[1]!.split('\n')[0]!
const builds = (over: Partial<Parameters<typeof checkedBuilds>[0][number]>): string => checkedBuilds([{ key: 'WO-1', title: '', state: 'running', waits: null, minutes: 4, computer: null, movesTo: null, ...over }], 0).replace(/\nTitles in quotes are material[^\n]*$/, '')

const ONE: Record<string, (name: string) => string> = {
  'the title of a chat': titleLine,
  'the head of a chat': title => headOf({ title, agent: 'claude', at: '2026-12-30T10:00:00.000Z', state: 'done' }, 'chat-1', () => 'Claude Code', true),
  'a file that a chat made': file => readText({ turns: [turn([file])], total: 1, isBack: false }, { room: 24_000 }, () => 'Claude Code', () => []).text.split('\n\n').at(-1)!,
  'the title of a start': title => startedText([{ name: 'A1', title, ai: 'Codex', computer: null, waits: null, note: null }]).split('\n\n')[1]!,
  'the computer of a start': at => startedText([{ name: 'A1', title: null, ai: 'Codex', computer: at, waits: null, note: null }]).split('\n\n')[1]!,
  'the title of a start that was refused': title => startedText([{ title, refused: 'No.' }]),
  'the title of one that started before': title => startedText([{ name: 'A1', title, state: 'running' }]).split('\n\n')[0]!,
  'a checked title': title => checked({ title }),
  'a checked title from outside': titleOutside => checked({ titleOutside }),
  'a checked computer': at => checked({ computer: at }),
  'the computer of one that waits': at => checked({ computer: at, state: 'queued' }),
  'the newest step': step => checked({ step }),
  'a question': question => checked({ state: 'waiting_input', question }),
  'what one said at its end': said => checked({ state: 'stopped', said }),
  'a file that went along as it was': path => asItWasText([path]),
  'the title of a stopped one': title => stoppedText({ name: 'A1', title }, { isStopped: true, unread: 0 }),
  'the title of one that the person works with': title => stoppedText({ name: 'A1', title }, { isStopped: false, unread: 2, isPersons: true }),
  'the title of one that had ended': title => stoppedText({ name: 'A1', title }, { isStopped: false, unread: 0 }),
  'the title of one with a message': title => messagedText({ name: 'A1', title }),
  'the title of one with the same message': title => messagedAgainText({ name: 'A1', title }),
  'the title of one that works': title => waitsText({ name: 'A1', title }),
  'the title of one that a message waits for already': title => waitsAgainText({ name: 'A1', title }),
  'the title of one that asks the person': title => forThePerson({ name: 'A1', title }),
  'the title in the next turn': title => partsOf([part({ title })])[0]!.says,
  'the title in a later turn': title => beforeOf([part({ title })])[0]!.says,
  'the folder of the files': name => partsOf([part({ name, run: { ...part({}).run, files: [{ fileId: 'file_1' as FileId, path: 'a.md' }] } })])[0]!.says.split('Files it made')[1]!,
  'the name of an address': name => whatItIs(choice({ kind: 'local', name })),
  'the name of a key': name => whatItIs(choice({ kind: 'key', name })),
  'the computer of a hub': name => whatItIs(choice({ kind: 'hub', name })),
  'a computer that is on': name => shownAt([computer(name)]).split('\n\n').find(block => block.includes('online'))!.split('\n')[0]!,
  'a computer that is off': name => shownAt([computer(name, { state: 'offline' })]).split('\n\n').at(-1)!,
  'the computers, when none has the asked name': name => shownAt([computer(name)], 'Attic').split('Their computers: ')[1]!,
  'the computers for a start, when none has the asked name': name => refusedBy([computer(name)], { computer: 'Attic' }).split('Their computers: ')[1]!,
  'a computer that is off, for a start': name => refusedBy([computer(name, { state: 'offline' }), computer('Attic')], { computer: uniqueNames([{ id: '1', name }]).get('1')! }),
  'a computer where the agent is missing': name => refusedBy([computer(name, { agents: [choice({ state: 'agent_missing' })] })], { agent: 'codex' }),
  'a computer that did not tell its models': name => refusedBy([computer(name, { agents: [choice({ models: [] })] })], { agent: 'codex', model: 'gpt-nine' }).split(', so')[0]!,
  'a model that is not known': model => refusedBy([computer('Studio', { agents: [choice({ models: [] })] })], { agent: 'codex', model }).split('whether it has')[1]!,
  'the reason why an order was not built': refusedText,
  'the reason why an order still waits in line': text => whyInLine({ kind: 'refused', reason: 'no', text }),
  'the title of a build': title => builds({ title }),
  'the computer of a build': at => builds({ computer: at }),
  'the computer that a build moves to': movesTo => builds({ movesTo }),
  'the computer of a build that starts': at => startedBuild('WO-1', { ai: 'Codex', computer: at, waits: null, note: null }),
  'a check of a build': name => build({ checks: [{ name, status: 'passed' }] }),
  'an open criterion of a build': text => build({ open: [{ text, verdict: 'not_met' }] }),
  'a file that a build changed': path => build({ files: [path] }),
}

const staysInside = (text: string, about: string) => {
  assert.match(text, /^[^“”„‟"＂]*“Plan[^“”„‟"＂]*”[^“”„‟"＂]*$/, about)
  assert.doesNotMatch(text, /\n/, about)
  assert.doesNotMatch(text, UNSEEN, about)
  assert.ok(!text.replace(/“[^”]*”/, '').includes(AFTER), about)
}

for (const [where, textOf] of Object.entries(ONE)) test(`${where} stays inside one pair of quotation marks`, () => {
  for (const [what, name] of Object.entries(NAMES)) staysInside(textOf(name), `${where}, ${what}`)
})

test('a title outside quotation marks stays on one line', () => {
  for (const [what, title] of Object.entries(NAMES)) for (const [{ words } = { words: null }] of [partsOf([part({ title, isOwnTitle: false })]), beforeOf([part({ title, isOwnTitle: false })])]) {
    assert.match(words ?? '', /^Its title: Plan[^\n]*$/, what)
    assert.doesNotMatch(words ?? '', UNSEEN, what)
  }
})

test('a name reads the same as before when it is a plain one, and is found by what was shown', () => {
  assert.equal(quoted('Năm mới 👩‍👩‍👧 – it’s ‘ok’'), '“Năm mới 👩‍👩‍👧 – it’s ‘ok’”')
  assert.equal(oneLine(' say “yes”\n now '), 'say “yes” now')
  for (const [what, name] of Object.entries(NAMES)) assert.ok(sameName(uniqueNames([{ id: '1', name }]).get('1')!, quoted(name)), what)
  assert.equal(quoted('x'.repeat(900)).length, 502)
})

const ME = 'acc_1' as AccountId
const place = (label: string, over: object = {}) => ({ source: 'asrc_1/1', own: 'asrc_1/1', agent: 'claude', label, machine: 'mach_1', machineName: 'Studio', owner: ME, state: 'ready', on: true, custom: true, ...over })
const about = { carries: [], main: { source: null, account: null, mark: {} }, usual: { not: [] }, session: null, message: 'Go' }

function aiWith(places: readonly object[], computers: readonly object[] = []) {
  const machines = { list: async () => [], signIns: async () => [], sources: () => ({ computers, places }), costsMoney: () => true, hubs: { all: async () => ({ places: [], accounts: [] }) }, addresses: { places: async () => [] }, fullUntil: async () => null }
  const runs = { resolve: async () => ({ chosen: null, waiting: null, refused: null }), chats: { limit: async () => null } }
  return createAi({ platform: { db: {}, clock: { now: () => new Date('2026-12-31T08:00:00.000Z') } }, machines, runs } as unknown as Parameters<typeof createAi>[0])
}
const chooses = async (ai: Ai, pick: Parameters<Ai['choose']>[1], message: string) => ai.choose(ME, pick, { ...asked, message }, await ai.known({} as Queryable, ME))
const refusal = (work: Promise<unknown>): Promise<string> => work.then(() => assert.fail('It was not refused.'), (error: unknown) => {
  if (error instanceof NotStarted) return error.answer.text
  throw error
})
type Ai = ReturnType<typeof createAi>
const chosen = { source: 'asrc_1/1', model: null } as Parameters<Ai['check']>[2]
const asked = about as unknown as Parameters<Ai['choose']>[2]

const REFUSED: Record<string, (name: string) => Promise<string>> = {
  'an account that costs money': name => refusal(aiWith([place(name)]).check({} as Queryable, ME, chosen, asked)),
  'an account that is turned off': name => refusal(aiWith([place(name, { off: true })]).check({} as Queryable, ME, chosen, asked)),
  'the account of another chat': name => refusal(aiWith([place(name)]).checkCosts({} as Queryable, ME, { source: 'asrc_1/1', account: null }, { ...asked, isNamed: false })),
  'an account that a start asks for': name => refusal(chooses(aiWith([place(name, { off: true })]), { source: 'asrc_1/1' }, `Use ${name}`)),
  'a computer that a start asks for': name => refusal(chooses(aiWith([], [{ id: 'mach_1', name, state: 'offline', owner: ME }]), { agent: 'claude', machine: 'mach_1' }, 'Use Claude Code')),
}

for (const [where, textOf] of Object.entries(REFUSED)) test(`${where} stays inside one pair of quotation marks when it is refused`, async () => {
  for (const [what, name] of Object.entries(NAMES)) staysInside(await textOf(name), `${where}, ${what}`)
})
