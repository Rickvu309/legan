import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, AiKind, SourceComputer, SourcePlace, SourceSetting } from '../../../../shared/index.ts'
import { decide, placeFor, type Bound, type Decision, type RuleAsk, type RuleFacts } from './rule.ts'

const ME = 'acct_me'
const REPO = 'github.com/example/shop'
const CLAUDE = 'claude/mark/one'
const CODEX = 'codex/mark/two'
const place = (over: Partial<SourcePlace> = {}): SourcePlace => ({ source: CLAUDE, own: 'agac_laptop/1', agent: 'claude', label: 'm•••@e•••.com', machine: 'laptop', machineName: 'Laptop', owner: ME, state: 'ready', on: true, shares: false, ...over })
const onDesktop = { own: 'agac_desktop/1', machine: 'desktop', machineName: 'Desktop' }
const codexOnDesktop = place({ ...onDesktop, own: 'agac_codex/1', source: CODEX, agent: 'codex', label: 'l•••@e•••.org' })
const computer = (id: string, name: string, over: Partial<SourceComputer> = {}): SourceComputer => ({ id, name, owner: ME, state: 'ready', repositories: [REPO], ...over })
const computers = [computer('desktop', 'Desktop'), computer('laptop', 'Laptop')]
const facts = (...places: SourcePlace[]): RuleFacts => ({ places, computers, home: 'laptop', starter: ME })
const without = (id: string, given: RuleFacts): RuleFacts => ({ ...given, computers: given.computers.map(c => (c.id === id ? { ...c, repositories: [] } : c)) })
const setting: SourceSetting = { agent: 'claude', source: CLAUDE, model: 'opus' }

const lent = (over: Partial<SourcePlace> = {}) => without('desktop', facts(place({ ...onDesktop, shares: true, ...over })))

const KINDS: AiKind[] = ['chat', 'document', 'message', 'thread', 'factory_chat', 'build', 'test']
const NEVER_WAITS: AiKind[] = ['build', 'test']
const ON_A_HUB = KINDS.filter(kind => kind !== 'test')
const ask = (kind: AiKind, over: Partial<RuleAsk> = {}): RuleAsk => ({ kind, setting, repository: NEVER_WAITS.includes(kind) ? REPO : null, ...over })

const told = (decision: Decision) => 'refused' in decision
  ? { refused: decision.refused, waits: decision.waits }
  : { source: decision.source, model: decision.model, machine: decision.machine, reason: decision.reason, because: decision.because, waits: decision.waits }

type Told = ReturnType<typeof told>
type Case = { name: string; ask: Partial<RuleAsk>; facts: RuleFacts; gives: Told; stuck?: true }

const CASES: Case[] = [
  {
    name: 'a pick wins over the setting and over the conversation',
    ask: { pick: { source: 'claude/mark/other', model: 'haiku' }, earlier: { source: CLAUDE, agent: 'claude', model: 'opus', machine: 'laptop' } },
    facts: facts(place(), place({ ...onDesktop, source: 'claude/mark/other' })),
    gives: { source: 'claude/mark/other', model: 'haiku', machine: 'desktop', reason: 'picked', because: 'same_source', waits: null },
  },
  {
    name: 'a pick of a program keeps the account the person set for it',
    ask: { pick: { agent: 'claude', model: 'haiku' }, setting: { agent: 'claude', source: 'claude/mark/other', model: 'opus' } },
    facts: facts(place(), place({ ...onDesktop, source: 'claude/mark/other' })),
    gives: { source: 'claude/mark/other', model: 'haiku', machine: 'desktop', reason: 'picked', because: 'same_source', waits: null },
  },
  {
    name: 'a pick of a program and a computer uses the account of that computer, not the one the person set',
    ask: { pick: { agent: 'claude', machine: 'desktop' } },
    facts: facts(place(), place({ ...onDesktop, source: 'claude/mark/other' })),
    gives: { source: 'claude/mark/other', model: null, machine: 'desktop', reason: 'picked', because: 'picked', waits: null },
  },
  {
    name: 'a picked computer is kept when the default one could do it',
    ask: { pick: { source: CLAUDE, machine: 'desktop' } },
    facts: facts(place(), place(onDesktop)),
    gives: { source: CLAUDE, model: null, machine: 'desktop', reason: 'picked', because: 'picked', waits: null },
  },
  {
    name: 'a follow-up stays with its source, its model and its computer',
    ask: { earlier: { source: 'claude/mark/other', agent: 'claude', model: 'haiku', machine: 'desktop' } },
    facts: facts(place(), place({ own: 'agac_second/1', source: 'claude/mark/other' }), place({ ...onDesktop, source: 'claude/mark/other' })),
    gives: { source: 'claude/mark/other', model: 'haiku', machine: 'desktop', reason: 'continues', because: 'holds_conversation', waits: null },
  },
  {
    name: 'a follow-up goes to another computer with the same source when its own is off',
    ask: { earlier: { source: CLAUDE, agent: 'claude', model: 'opus', machine: 'desktop' } },
    facts: facts(place(), place({ ...onDesktop, state: 'offline' })),
    gives: { source: CLAUDE, model: 'opus', machine: 'laptop', reason: 'continues', because: 'your_default', waits: null },
  },
  {
    name: 'a follow-up on work from before sources were stored keeps the sign-in of the computer it ran on',
    ask: { earlier: { source: null, agent: 'claude', model: 'opus', machine: 'desktop' } },
    facts: facts(place(), place({ ...onDesktop, source: 'claude/mark/other' })),
    gives: { source: 'claude/mark/other', model: 'opus', machine: 'desktop', reason: 'continues', because: 'holds_conversation', waits: null },
  },
  {
    name: 'a follow-up on work from before sources were stored waits when that computer is off',
    ask: { earlier: { source: null, agent: 'claude', model: 'opus', machine: 'desktop' } },
    facts: facts(place(), place({ ...onDesktop, source: 'claude/mark/other', state: 'offline' })),
    gives: { source: 'claude/mark/other', model: 'opus', machine: null, reason: 'continues', because: null, waits: { state: 'offline', computer: 'Desktop' } },
    stuck: true,
  },
  {
    name: 'the source is ready on the default computer',
    ask: {},
    facts: facts(place(onDesktop), place()),
    gives: { source: CLAUDE, model: 'opus', machine: 'laptop', reason: 'your_setting', because: 'your_default', waits: null },
  },
  {
    name: 'the source is ready only on another computer',
    ask: {},
    facts: facts(place({ state: 'offline' }), place(onDesktop)),
    gives: { source: CLAUDE, model: 'opus', machine: 'desktop', reason: 'your_setting', because: 'same_source', waits: null },
  },
  {
    name: 'nothing moves to a different source that is ready',
    ask: {},
    facts: facts(place({ state: 'signed_out' }), codexOnDesktop, place({ ...onDesktop, source: 'claude/mark/other' })),
    gives: { source: CLAUDE, model: 'opus', machine: null, reason: 'your_setting', because: null, waits: { state: 'signed_out', computer: 'Laptop' } },
    stuck: true,
  },
]

for (const kind of KINDS) {
  for (const row of CASES) {
    test(`${kind}: ${row.name}`, () => {
      const never = NEVER_WAITS.includes(kind)
      const gives = row.stuck && never ? { refused: 'cannot_start', waits: 'waits' in row.gives ? row.gives.waits : null }
        : never && 'because' in row.gives && row.gives.because === 'same_source' ? { ...row.gives, because: 'has_repository' } : row.gives
      assert.deepEqual(told(decide(ask(kind, row.ask), row.facts)), gives)
    })
  }
}

const GROK_CHECKED = { agent: 'grok' as const, source: null, model: null }
const checkedOn = (checking: Partial<Record<string, Partial<SourceComputer>>>, ...places: SourcePlace[]): RuleFacts => {
  const given = facts(...places)
  return { ...given, computers: given.computers.map(c => ({ ...c, ...checking[c.id] })) }
}
const everywhere = (given: RuleFacts, checking: AgentId[]): RuleFacts => ({ ...given, computers: given.computers.map(c => ({ ...c, checking })) })

test('the check of an agent changes only what work waits for, never what starts, where it runs or what is refused', () => {
  for (const kind of KINDS) for (const repository of [null, REPO]) for (const row of CASES) {
    const [plain, other, checked] = [row.facts, everywhere(row.facts, ['grok']), everywhere(row.facts, ['claude', 'codex', 'grok'])].map(given => decide(ask(kind, { ...row.ask, repository }), given))
    const name = `${kind}, ${repository ?? 'no repository'}: ${row.name}`
    assert.deepEqual(other, plain, name)
    if (NEVER_WAITS.includes(kind)) assert.deepEqual(checked, plain, name)
    else {
      assert.deepEqual({ ...checked, waits: null }, { ...plain, waits: null }, name)
      assert.equal(!checked!.waits, !plain!.waits, name)
    }
  }
})

test('an agent that isn’t signed in on a computer changes no decision', () => {
  for (const kind of KINDS) for (const row of CASES) {
    const given = { ...row.facts, computers: row.facts.computers.map(c => ({ ...c, signedOut: ['claude', 'codex', 'grok'] as const })) }
    assert.deepEqual(decide(ask(kind, row.ask), given), decide(ask(kind, row.ask), row.facts), `${kind}: ${row.name}`)
  }
})

test('a build and a test are refused in the same words while an agent is checked', () => {
  for (const kind of NEVER_WAITS) for (const agent of ['claude', 'codex', 'grok'] as const) for (const repository of [null, REPO]) {
    const asked = ask(kind, { setting: { agent, source: null, model: null }, repository })
    const refused = decide(asked, facts())
    assert.ok('refused' in refused)
    assert.deepEqual(decide(asked, everywhere(facts(), [agent])), refused, `${kind}, ${agent}, ${repository ?? 'no repository'}`)
  }
})

const waitsOf = (given: RuleFacts, over: Partial<RuleAsk> = {}) => {
  const decision = decide(ask('chat', { setting: GROK_CHECKED, ...over }), given)
  assert.ok(!('refused' in decision))
  return [decision.machine, decision.waits]
}
const checkedThere = (name: string) => [null, { state: 'agent_not_ready', computer: name, unchecked: true }]

test('work names the computer that checks its agent, the one it ran on before the default one, and never one that can’t check', () => {
  const checking = ['grok' as const]
  const both = { desktop: { checking }, laptop: { checking } }
  const nowhere = [null, { state: 'no_place', computer: null }]
  assert.deepEqual(waitsOf(checkedOn(both)), checkedThere('Laptop'))
  assert.deepEqual(waitsOf({ ...checkedOn(both), home: null }), checkedThere('Desktop'))
  assert.deepEqual(waitsOf(checkedOn(both), { earlier: { source: null, agent: 'grok', model: null, machine: 'desktop' } }), checkedThere('Desktop'))
  assert.deepEqual(waitsOf(checkedOn({ desktop: { checking } })), checkedThere('Desktop'))
  for (const state of ['offline', 'paused'] as const) {
    assert.deepEqual(waitsOf(checkedOn({ desktop: { checking }, laptop: { checking, state } })), checkedThere('Desktop'), state)
    assert.deepEqual(waitsOf(checkedOn({ laptop: { checking, state } })), nowhere, state)
  }
  assert.deepEqual(waitsOf(checkedOn({ desktop: { checking }, laptop: { checking, owner: 'acct_other' } })), checkedThere('Desktop'))
  assert.deepEqual(waitsOf(checkedOn({ laptop: { checking, owner: 'acct_other' } })), nowhere)
  const signedOut = place({ agent: 'grok', source: 'grok/mark/one', state: 'signed_out' })
  assert.deepEqual(waitsOf(checkedOn({ desktop: { checking } }, signedOut)), [null, { state: 'signed_out', computer: 'Laptop' }])
})

test('work sent to the computer that still checks the picked agent waits for it there, and a build doesn’t', () => {
  const given = checkedOn({ desktop: { checking: ['grok'] } })
  const pick = { agent: 'grok' as const, model: null, machine: 'desktop' }
  const refused = { refused: 'machine_unknown', waits: null }
  assert.deepEqual(waitsOf(given, { pick }), ['desktop', { state: 'agent_not_ready', computer: 'Desktop', unchecked: true }])
  assert.deepEqual(told(decide(ask('chat', { pick: { ...pick, machine: 'laptop' } }), given)), refused)
  assert.deepEqual(told(decide(ask('chat', { pick: { ...pick, agent: 'codex' } }), given)), refused)
  assert.deepEqual(told(decide(ask('chat', { pick, repository: REPO }), given)), refused)
  assert.deepEqual(told(decide(ask('chat', { pick: { ...pick, machine: 'gone' } }), given)), refused)
  for (const kind of NEVER_WAITS) for (const repository of [null, REPO]) assert.deepEqual(told(decide(ask(kind, { pick, repository }), given)), refused, `${kind}, ${repository ?? 'no repository'}`)
  assert.deepEqual(told(decide(ask('chat', { pick }), checkedOn({ desktop: { checking: ['grok'], owner: 'acct_other' } }))), { ...refused, refused: 'not_your_source' })
})

test('work for a picked computer names that computer when it goes away during the check, or when the check ends without an account', () => {
  const decision = decide(ask('chat', { pick: { agent: 'grok', model: null, machine: 'desktop' } }), checkedOn({ desktop: { checking: ['grok'] } }))
  assert.ok(!('refused' in decision) && decision.bound)
  const elsewhere = place({ agent: 'grok', source: 'grok/mark/one' })
  for (const [desktop, state] of [[{ state: 'offline' }, 'offline'], [{ state: 'paused' }, 'paused'], [{}, 'no_place']] as const) {
    assert.deepEqual(placeFor(decision.bound, checkedOn({ desktop }, elsewhere)).waits, { state, computer: 'Desktop' })
  }
  assert.equal(placeFor(decision.bound, facts(elsewhere, place({ ...onDesktop, agent: 'grok', source: 'grok/mark/two' }))).machine, 'desktop')
})

test('a delivery and a run of the checks use no AI and go to the computer that built it', () => {
  for (const kind of ['delivery', 'checks'] as const) {
    assert.deepEqual(told(decide({ kind, setting, machine: 'desktop' }, facts(place({ state: 'signed_out' })))), { source: null, model: null, machine: 'desktop', reason: 'built_here', because: 'built_here', waits: null })
    assert.deepEqual(told(decide({ kind, setting, machine: 'gone' }, facts(place()))), { refused: 'machine_unknown', waits: null })
  }
})

test('the conversation and Factory drafting take only Claude Code', () => {
  for (const kind of ['thread', 'factory_chat'] as const) {
    assert.deepEqual(told(decide(ask(kind, { pick: { source: CODEX } }), facts(place(), codexOnDesktop))), { refused: 'needs_claude', waits: null })
  }
})

test('a pick of another program uses the account that has it, and waits when no computer has it', () => {
  assert.deepEqual(told(decide(ask('chat', { pick: { agent: 'codex', model: null } }), facts(place(), codexOnDesktop))), { source: CODEX, model: null, machine: 'desktop', reason: 'picked', because: 'same_source', waits: null })
  assert.deepEqual(told(decide(ask('chat', { pick: { agent: 'codex', machine: 'laptop' } }), facts(place(), codexOnDesktop))), { refused: 'machine_unknown', waits: null })
  assert.equal((decide(ask('chat', { pick: { agent: 'codex' } }), facts(place())) as { waits: unknown }).waits !== null, true)
})

test('a pick that is not one of the person’s own sources, or not on that computer, is refused', () => {
  assert.deepEqual(told(decide(ask('chat', { pick: { source: 'claude/mark/stranger' } }), facts(place()))), { refused: 'source_unknown', waits: null })
  assert.deepEqual(told(decide(ask('chat', { pick: { source: CLAUDE, machine: 'desktop' } }), facts(place(), codexOnDesktop))), { refused: 'machine_unknown', waits: null })
})

test('a person who set nothing gets the source of their default agent on the default computer', () => {
  const untouched: SourceSetting = { agent: 'claude', source: null, model: null }
  const chosen = decide(ask('message', { setting: untouched }), facts(place({ ...onDesktop, source: 'claude/mark/other' }), place({ state: 'offline' })))
  assert.deepEqual(told(chosen), { source: CLAUDE, model: null, machine: null, reason: 'default_agent', because: null, waits: { state: 'offline', computer: 'Laptop' } })
})

const A = CLAUDE
const B = 'claude/mark/other'
const onB = (over: Partial<SourcePlace> = {}) => place({ ...onDesktop, source: B, ...over })
const off = { state: 'disconnected', on: false, off: true } as const
const belongsToA = { source: A, agent: 'claude', model: 'opus', machine: 'laptop' } as const

const WHICH: { name: string; places: SourcePlace[]; earlier?: RuleAsk['earlier']; home?: string; source: string | null; waits: string | null }[] = [
  { name: 'one account is on', places: [place()], source: A, waits: null },
  { name: 'one account is on, on two computers', places: [place(), place(onDesktop)], source: A, waits: null },
  { name: 'one account is on and its computer is off', places: [place({ state: 'offline' })], source: A, waits: 'offline' },
  { name: 'two are on', places: [place(), onB()], source: null, waits: 'choose' },
  { name: 'two are on and one is offline', places: [place({ state: 'offline' }), onB()], source: null, waits: 'choose' },
  { name: 'two are on and one is on the default computer', places: [place({ state: 'offline' }), onB()], home: 'laptop', source: A, waits: 'offline' },
  { name: 'two are on and one is on a Windows computer that can’t start work', places: [place({ state: 'windows' }), onB()], source: B, waits: null },
  { name: 'the default computer is a Windows computer that can’t start work', places: [place({ state: 'windows' }), onB()], home: 'laptop', source: A, waits: 'windows' },
  { name: 'A was disconnected and the work is new', places: [place(off), onB()], source: B, waits: null },
  { name: 'A was disconnected on the default computer and the work is new', places: [place(off), onB()], home: 'laptop', source: B, waits: null },
  { name: 'A waits for a yes and the work is new', places: [place({ state: 'changed', on: false }), onB()], source: B, waits: null },
  { name: 'A was disconnected and the work belongs to A', places: [place(off), onB()], earlier: belongsToA, source: A, waits: 'disconnected' },
  { name: 'A was disconnected and the work belongs to A from before accounts were stored', places: [place(off), onB()], earlier: { ...belongsToA, source: null }, source: A, waits: 'disconnected' },
]

for (const { name, places, earlier = null, home = null, source, waits } of WHICH) {
  test(`which account, when nothing names one: ${name}`, () => {
    for (const kind of KINDS) {
      const decision = decide(ask(kind, { setting: { agent: 'claude', source: null, model: null }, earlier }), { ...facts(...places), home })
      assert.equal(decision.waits?.state ?? null, waits, kind)
      if (NEVER_WAITS.includes(kind) && waits) assert.equal('refused' in decision && decision.refused, 'cannot_start', kind)
      else assert.equal('source' in decision && decision.source, source, kind)
    }
  })
}

const OLD = { on: true, unmarked: true } as const

for (const { name, places, home = null, chat, build } of [
  { name: 'one computer sends no mark', places: [place(OLD), onB()], chat: A, build: null },
  { name: 'one computer sends no mark and only the other one is ready', places: [place({ ...OLD, state: 'offline' }), onB()], chat: B, build: null },
  { name: 'one of them is on the default computer', places: [place(OLD), onB()], home: 'desktop', chat: B, build: B },
  { name: 'the shown addresses differ', places: [place(OLD), onB({ label: 'l•••@e•••.org' })], chat: null, build: null },
  { name: 'every computer sends its mark', places: [place(), onB()], chat: null, build: null },
  { name: 'two others send different marks', places: [place(), onB(), place({ ...OLD, source: 'agac_old/1', own: 'agac_old/1', machine: 'old', machineName: 'Old' })], chat: null, build: null },
] as { name: string; places: SourcePlace[]; home?: string; chat: string | null; build: string | null }[]) {
  test(`two accounts that look the same, from a computer with an old runner: ${name}`, () => {
    for (const kind of KINDS) {
      const decision = decide(ask(kind, { setting: { agent: 'claude', source: null, model: null } }), { ...facts(...places), home })
      const wanted = NEVER_WAITS.includes(kind) ? build : chat
      assert.equal('source' in decision ? decision.source : null, wanted, kind)
      assert.equal(decision.waits?.state ?? null, wanted ? null : 'choose', kind)
    }
  })
}

test('the account the setting names counts, also when another one is ready', () => {
  const named = decide(ask('chat', { setting: { agent: 'claude', source: B, model: null } }), { ...facts(place(), onB({ state: 'offline' })), home: null })
  assert.deepEqual([(named as { source: string }).source, named.waits?.state], [B, 'offline'])
})

test('work queued before any computer is there takes the first source of its agent that appears', () => {
  const untouched: SourceSetting = { agent: 'claude', source: null, model: null }
  const none = decide(ask('message', { setting: untouched }), { places: [], computers: [], home: null, starter: ME })
  assert.ok('bound' in none && none.bound)
  assert.deepEqual([none.source, none.machine, none.waits], [null, null, { state: 'no_place', computer: null }])
  assert.deepEqual(placeFor(none.bound, facts(codexOnDesktop)).waits, { state: 'no_place', computer: null })
  assert.equal(placeFor(none.bound, facts(codexOnDesktop, place())).machine, 'laptop')
})

test('a source that got its shared mark after the run was queued is still the same sign-in', () => {
  const bound: Bound = { agent: 'claude', source: 'agac_laptop/1', only: null, prefer: null, repository: null, lent: false }
  const placed = placeFor(bound, facts(place({ state: 'offline' }), place(onDesktop)))
  assert.deepEqual([placed.source, placed.machine], [CLAUDE, 'desktop'])
})

test('a source with no computer left waits and is never swapped', () => {
  const bound: Bound = { agent: 'claude', source: 'claude/mark/gone', only: null, prefer: 'laptop', repository: null, lent: false }
  assert.deepEqual(placeFor(bound, facts(place(), codexOnDesktop)), { source: 'claude/mark/gone', label: null, machine: null, lender: null, because: null, waits: { state: 'no_place', computer: null } })
})

test('a program that only somebody else’s computer has is never taken from there', () => {
  const theirs = facts(place(), { ...codexOnDesktop, owner: 'acct_other' })
  const given = { ...theirs, computers: [computer('desktop', 'Desktop', { owner: 'acct_other' }), computer('laptop', 'Laptop')] }
  assert.deepEqual(told(decide(ask('chat', { pick: { agent: 'codex' } }), given)), { source: null, model: null, machine: null, reason: 'picked', because: null, waits: { state: 'no_place', computer: null } })
  assert.deepEqual(told(decide(ask('chat', { pick: { agent: 'codex', machine: 'desktop' } }), given)), { refused: 'not_your_source', waits: null })
})

const GONE = 'claude/mark/gone'
const goneIs: Partial<RuleAsk>[] = [{ setting: { ...setting, source: GONE } }, { earlier: { source: GONE, agent: 'claude', model: null, machine: 'desktop' } }]

test('a pick that names only the program keeps an account that is gone, as without the pick, and one that also names a computer uses the account there', () => {
  for (const over of goneIs) {
    for (const kind of KINDS) {
      const [plain, picked, placed] = [undefined, { agent: 'claude' as const, model: 'haiku' }, { agent: 'claude' as const, machine: 'laptop' }].map(pick => decide(ask(kind, { ...over, ...(pick && { pick }) }), facts(place())))
      const waits = { state: 'no_place', computer: null }
      if (NEVER_WAITS.includes(kind)) assert.deepEqual([told(picked!), told(plain!)], Array.from({ length: 2 }, () => ({ refused: 'cannot_start', waits })), kind)
      else assert.deepEqual([told(picked!), 'source' in plain! && [plain.source, plain.waits]], [{ source: GONE, model: 'haiku', machine: null, reason: 'picked', because: null, waits }, [GONE, waits]], kind)
      assert.equal('machine' in placed! && placed.machine, 'laptop', kind)
    }
  }
})

test('a build runs only where the repository is, and says so', () => {
  const elsewhere = decide(ask('build'), without('laptop', facts(place(), place(onDesktop))))
  assert.deepEqual(told(elsewhere), { source: CLAUDE, model: 'opus', machine: 'desktop', reason: 'your_setting', because: 'has_repository', waits: null })
  assert.deepEqual(told(decide(ask('build'), without('laptop', facts(place())))), { refused: 'cannot_start', waits: { state: 'no_repository', computer: 'Laptop' } })
})

test('a job queued for a sign-in waits when another person’s sign-in took its place and was accepted', () => {
  const bound: Bound = { agent: 'claude', source: 'agac_laptop/1', only: null, prefer: null, repository: null, lent: false }
  const replaced = facts(place({ source: 'agac_laptop/2', own: 'agac_laptop/2' }), codexOnDesktop)
  const placed = placeFor(bound, replaced)
  assert.deepEqual([placed.source, placed.machine, placed.waits], ['agac_laptop/1', null, { state: 'no_place', computer: null }])
})

test('a build that lends another computer’s account runs when it is picked, and never by itself', () => {
  const picked = decide(ask('build', { pick: { source: CLAUDE, machine: 'laptop' } }), lent())
  assert.deepEqual(told(picked), { source: CLAUDE, model: null, machine: 'laptop', reason: 'picked', because: 'picked', waits: null })
  assert.equal('lender' in picked && picked.lender, 'desktop')
  assert.deepEqual(told(decide(ask('build', { pick: { source: CLAUDE, machine: 'laptop' } }), lent({ shares: false }))), { refused: 'cannot_start', waits: { state: 'not_shared', computer: 'Desktop' } })
  assert.deepEqual(told(decide(ask('build'), lent())), { refused: 'cannot_start', waits: { state: 'no_repository', computer: 'Desktop' } })
  assert.deepEqual(told(decide(ask('document', { pick: { source: CLAUDE, machine: 'laptop' } }), lent())), { refused: 'machine_unknown', waits: null })
})

test('a computer and a sign-in count only for the person who paired it', () => {
  const theirs = { ...onDesktop, owner: 'acct_other' }
  const two = [computer('desktop', 'Desktop', { owner: 'acct_other' }), computer('laptop', 'Laptop')]
  const given = (...places: SourcePlace[]): RuleFacts => ({ ...facts(...places), computers: two })
  const refused = { refused: 'not_your_source', waits: null }
  const other = 'claude/mark/other'
  const both = given(place(), place({ ...theirs, source: other }))
  assert.deepEqual(decide(ask('chat', { pick: { source: other } }), both), refused)
  assert.deepEqual(decide(ask('chat', { pick: { source: CLAUDE, machine: 'desktop' } }), both), refused)
  assert.deepEqual(decide(ask('chat', { setting: { ...setting, source: other } }), both), refused)
  assert.deepEqual(decide(ask('chat', { earlier: { source: other, agent: 'claude', model: null, machine: 'desktop' } }), both), refused)
  for (const kind of NEVER_WAITS) {
    const picked = ask(kind, { pick: { source: CLAUDE, machine: 'desktop' } })
    assert.deepEqual(decide(picked, both), decide(picked, { ...facts(place()), computers: [computer('laptop', 'Laptop')] }))
  }
  assert.deepEqual(decide(ask('chat'), { ...both, starter: 'acct_third' }), refused)
  assert.deepEqual(told(decide(ask('chat', { pick: { source: CLAUDE } }), given(place({ state: 'offline' }), place(theirs)))), { source: CLAUDE, model: null, machine: null, reason: 'picked', because: null, waits: { state: 'offline', computer: 'Laptop' } })
  for (const kind of ['delivery', 'checks'] as const) {
    const work = { kind, setting, machine: 'desktop' }
    assert.deepEqual(decide(work, both), decide({ ...work, machine: 'gone' }, both))
    assert.deepEqual(decide(work, { ...both, starter: theirs.owner }), decide(work, facts()))
  }
})

const HUB = 'claude/hub/desktop'
const hub = (over: Partial<SourcePlace> = {}) => place({ source: HUB, own: HUB, label: 'the hub on Desktop', hub: 'Desktop', ...over })
const hubOnStudio = { machine: 'studio', machineName: 'Studio' }
const untouched: SourceSetting = { agent: 'claude', source: null, model: null }

for (const { name, places, earlier = null, home = null } of [
  { name: 'one plan, on the computer that joined', places: [place()] },
  { name: 'one plan, on another computer than the one that joined', places: [place(onDesktop)] },
  { name: 'one plan, and the joined computer is the default one', places: [place(onDesktop)], home: 'laptop' },
  { name: 'one plan, and its computer is off', places: [place({ state: 'offline' })] },
  { name: 'one plan that is signed out', places: [place({ state: 'signed_out' })] },
  { name: 'one plan that has expired', places: [place({ state: 'expired' })] },
  { name: 'one plan whose sign-in changed and waits for a yes', places: [place({ state: 'changed', on: false })] },
  { name: 'one plan whose sign-in changed, on a computer that is off', places: [place({ state: 'offline', on: false })] },
  { name: 'two plans and no default computer', places: [place(), onB()] },
  { name: 'two plans and a default computer', places: [place(), onB()], home: 'desktop' },
  { name: 'one plan is off in Legan and one is on', places: [place(off), onB()], home: 'laptop' },
  { name: 'work that belongs to a plan', places: [place(), onB()], earlier: belongsToA },
  { name: 'work that belongs to a plan from before accounts were stored', places: [place(), onB()], earlier: { ...belongsToA, source: null } },
  { name: 'work from before accounts were stored, on a computer that only joined', places: [place(onDesktop)], earlier: { ...belongsToA, source: null } },
] as { name: string; places: SourcePlace[]; earlier?: RuleAsk['earlier']; home?: string }[]) {
  test(`joining a hub changes nothing without a setting for it: ${name}`, () => {
    for (const kind of KINDS) {
      const at = (all: SourcePlace[]) => decide(ask(kind, { setting: untouched, earlier }), { ...facts(...all), home })
      assert.deepEqual(at([...places, hub(), hub(hubOnStudio)]), at(places), kind)
    }
  })
}

test('joining a hub changes nothing for work that a setting or a pick sends to a plan', () => {
  for (const kind of KINDS) {
    for (const over of [{ setting }, { pick: { source: CLAUDE } }, { pick: { source: CLAUDE, machine: 'laptop' } }]) {
      const at = (all: SourcePlace[]) => decide(ask(kind, over), facts(...all))
      assert.deepEqual(at([place({ state: 'signed_out' }), hub()]), at([place({ state: 'signed_out' })]), kind)
    }
  }
})

test('the hub is taken by itself only when the program has no sign-in, or only ones the person turned off, on any computer', () => {
  for (const kind of ON_A_HUB) {
    for (const places of [[hub()], [place(off), hub()], [place({ ...off, state: 'offline' }), hub()], [codexOnDesktop, hub()]]) {
      const taken = decide(ask(kind, { setting: untouched }), facts(...places))
      assert.deepEqual([told(taken), 'label' in taken && taken.label], [{ source: HUB, model: null, machine: 'laptop', reason: 'default_agent', because: 'your_default', waits: null }, 'the hub on Desktop'], kind)
    }
  }
})

const address = (over: Partial<SourcePlace> = {}) => place({ source: 'asrc_1/1', own: 'asrc_1/1', label: 'My gateway', custom: { kind: 'key', model: 'big-model' }, ...over })

test('an address with a key is never taken by itself: not before the hub, not when every sign-in is turned off, and not when it is the only one', () => {
  for (const kind of KINDS) {
    const at = (...places: SourcePlace[]) => decide(ask(kind, { setting: untouched }), facts(...places))
    for (const places of [[place()], [place(), hub()], [place(off), hub()], [hub()], [place(off)]]) assert.deepEqual(at(address(), ...places), at(...places), kind)
    const alone = at(address())
    if (kind === 'test') {
      assert.equal('refused' in alone && alone.refused, 'only_its_own_account')
      continue
    }
    assert.equal(alone.waits?.state, 'only_by_choice', kind)
    assert.equal('source' in alone ? alone.source ?? null : null, null, kind)
  }
  assert.deepEqual(sourceOf(decide(ask('chat', { setting: untouched, pick: { source: 'asrc_1/1' } }), facts(address(), hub()))), ['asrc_1/1', null])
})

const MIRAS = 'claude/hub/guest_anna'
const miras = (over: Partial<SourcePlace> = {}) => place({ source: MIRAS, own: MIRAS, label: 'Mira’s hub', hub: 'Mira', guest: true, ...over })
const OFFERED = { state: 'only_by_choice', computer: 'Laptop', name: 'Mira’s hub', costs: false, hub: 'Mira', guest: true }

test('another person’s hub takes no work by itself, whatever is wrong with the person’s own sign-in', () => {
  const own: Record<string, SourcePlace[]> = {
    'gone': [], 'off': [place(off)], 'off, on a computer that is off': [place({ ...off, state: 'offline' })], 'expired': [place({ state: 'expired' })], 'signed out': [place({ state: 'signed_out' })],
    'on a computer that is off': [place({ state: 'offline' })], 'on another computer that is off': [place({ ...onDesktop, state: 'offline' })], 'for another program': [codexOnDesktop],
  }
  const before = { agent: 'claude', source: null, model: null, machine: 'laptop' } as const
  for (const kind of ON_A_HUB) {
    for (const [name, places] of Object.entries(own)) {
      for (const home of ['desktop', 'laptop', null]) {
        for (const over of [{}, { earlier: before }, { earlier: { ...before, machine: 'desktop' } }, { pick: { agent: 'claude' } }, { pick: { agent: 'claude', machine: 'laptop' } }] satisfies Partial<RuleAsk>[]) {
          const at = (...all: SourcePlace[]) => decide(ask(kind, { setting: untouched, ...over }), { ...facts(...all), home })
          const found = at(...places, miras())
          assert.ok(found.waits, `${kind}: ${name}`)
          assert.notEqual('source' in found && found.source, MIRAS, `${kind}: ${name}`)
          if (found.waits.state !== 'only_by_choice') assert.deepEqual(found, at(...places), `${kind}: ${name}`)
          else assert.deepEqual([found.waits, 'source' in found ? found.source ?? null : null], [OFFERED, null], `${kind}: ${name}`)
        }
      }
    }
  }
})

test('work that waited before the person joined another person’s hub still waits after it', () => {
  const bound: Bound = { agent: 'claude', source: null, only: null, prefer: null, repository: null, lent: false }
  for (const places of [[], [place(off)], [place({ state: 'expired' })]]) for (const only of [null, 'laptop']) assert.notEqual(placeFor({ ...bound, only }, facts(...places, miras())).source, MIRAS)
  assert.deepEqual(placeFor(bound, facts(miras())).waits, OFFERED)
})

test('another person’s hub stands beside the person’s own hub without taking its work', () => {
  const taken = decide(ask('chat', { setting: untouched }), { ...facts(miras(), hub(onDesktop)), home: 'laptop' })
  assert.deepEqual(['source' in taken && taken.source, taken.waits], [HUB, null])
})

test('another person’s hub takes the work that a pick or a setting sends to it, and only while it answers', () => {
  const chosen: SourceSetting = { agent: 'claude', source: MIRAS, model: null }
  for (const kind of ON_A_HUB) for (const over of [{ setting: chosen }, { setting: untouched, pick: { source: MIRAS } }]) {
    const at = (given: SourcePlace) => decide(ask(kind, over), facts(place(), given))
    const taken = at(miras())
    assert.deepEqual(['source' in taken && taken.source, 'machine' in taken && taken.machine, taken.waits], [MIRAS, 'laptop', null], kind)
    assert.deepEqual(at(miras({ state: 'hub_off' })).waits, { state: 'hub_off', computer: 'Laptop', hub: 'Mira', guest: true }, kind)
  }
})

const joined = (laptop: Partial<SourcePlace> = {}): RuleFacts => ({ ...facts(place(), hub(laptop), hub(hubOnStudio)), computers: [...computers, computer('studio', 'Studio')] })

test('a setting for the hub sends work to any computer that joined it, the default one first', () => {
  const chosen: SourceSetting = { agent: 'claude', source: HUB, model: 'opus' }
  for (const kind of ON_A_HUB) {
    const because = NEVER_WAITS.includes(kind) ? 'has_repository' : 'same_source'
    assert.deepEqual(told(decide(ask(kind, { setting: chosen }), joined())), { source: HUB, model: 'opus', machine: 'laptop', reason: 'your_setting', because: 'your_default', waits: null }, kind)
    assert.deepEqual(told(decide(ask(kind, { setting: chosen }), joined({ state: 'offline' }))), { source: HUB, model: 'opus', machine: 'studio', reason: 'your_setting', because, waits: null }, kind)
  }
})

test('work sent to a hub that is off, or that no computer uses now, waits and never moves to a plan', () => {
  const bound: Bound = { agent: 'claude', source: HUB, only: null, prefer: 'laptop', repository: null, lent: false }
  assert.deepEqual(placeFor(bound, facts(place(), hub({ state: 'hub_off' }))), { source: HUB, label: 'the hub on Desktop', machine: null, lender: null, because: null, waits: { state: 'hub_off', computer: 'Laptop', hub: 'Desktop' } })
  assert.deepEqual(placeFor(bound, facts(place())), { source: HUB, label: null, machine: null, lender: null, because: null, waits: { state: 'no_place', computer: null } })
})

test('a build through a hub is never lent: not to a computer that has not joined, and not when it answers a question after the join was stopped', () => {
  const shared = facts(place({ ...onDesktop, shares: true }), hub({ shares: true }))
  assert.deepEqual(told(decide(ask('build', { pick: { source: HUB, machine: 'desktop' } }), shared)), { refused: 'machine_unknown', waits: null })
  const answered = decide(ask('build', { machine: 'laptop', earlier: { source: HUB, agent: 'claude', model: null, machine: 'laptop' } }), facts(place({ shares: true })))
  assert.ok('bound' in answered && answered.bound)
  assert.deepEqual([answered.bound.lent, answered.source, answered.lender, answered.waits?.state], [false, HUB, null, 'no_place'])
})

const besideTheirs = (...places: SourcePlace[]): RuleFacts => ({ ...facts(...places), computers: [...computers, computer('studio', 'Studio', { owner: 'acct_other' })] })

test('another person’s joined computer is never used, and their plan does not stand in the way of the person’s own hub', () => {
  const theirs = { ...hubOnStudio, owner: 'acct_other' }
  const refused = { refused: 'not_your_source', waits: null }
  for (const kind of ON_A_HUB) {
    assert.deepEqual(decide(ask(kind, { pick: { source: HUB, machine: 'studio' } }), besideTheirs(hub(theirs), hub())), kind === 'build' ? { refused: 'machine_unknown', waits: null } : refused, kind)
    for (const over of [{ pick: { source: HUB } }, { setting: { agent: 'claude', source: HUB, model: null } as SourceSetting }]) {
      const at = (all: SourcePlace[]) => decide(ask(kind, over), besideTheirs(...all))
      assert.deepEqual(at([hub(theirs)]), at([]), kind)
      assert.deepEqual(decide(ask(kind, over), { ...besideTheirs(hub(theirs)), starter: 'acct_third' }), kind === 'build' ? decide(ask(kind, over), { ...facts(), computers: [] }) : refused, kind)
    }
    const alone = (all: SourcePlace[]) => decide(ask(kind, { setting: untouched }), besideTheirs(...all))
    assert.deepEqual(alone([hub(theirs)]), alone([]), kind)
    assert.deepEqual(told(alone([place({ ...onDesktop, owner: 'acct_other' }), hub(theirs), hub()])), { source: HUB, model: null, machine: 'laptop', reason: 'default_agent', because: 'your_default', waits: null }, kind)
  }
  const waiting = decide(ask('chat', { pick: { source: HUB } }), besideTheirs(hub({ state: 'offline' }), hub(theirs)))
  assert.deepEqual('waits' in waiting && waiting.waits, { state: 'offline', computer: 'Laptop' })
})

test('a pick of a program and a computer looks at that computer only, so a joined one without a sign-in goes through the hub', () => {
  const taken = ['laptop', 'desktop'].map(machine => decide(ask('chat', { setting: untouched, pick: { agent: 'claude', machine } }), facts(place(onDesktop), hub())))
  assert.deepEqual(taken.map(each => 'source' in each && each.source), [HUB, CLAUDE])
})

const chat = (over: Partial<RuleAsk>, ...places: SourcePlace[]) => decide(ask('chat', { setting: untouched, ...over }), facts(...places))
const whyOf = (decision: Decision) => ('bound' in decision ? [decision.hubBecause, decision.bound?.hubBecause] : decision)
const sourceOf = (decision: Decision) => 'source' in decision && [decision.source, decision.waits]

test('work through a hub says why it was taken when nobody named it, and the reason stays with the job', () => {
  assert.deepEqual(whyOf(chat({}, hub())), ['no_sign_in', 'no_sign_in'])
  assert.deepEqual(whyOf(chat({ pick: { agent: 'claude' } }, place(off), hub())), ['no_sign_in', 'no_sign_in'])
  assert.deepEqual(whyOf(chat({ pick: { agent: 'claude', machine: 'laptop' } }, place(onDesktop), hub())), ['no_sign_in_there', 'no_sign_in_there'])
  for (const over of [{ pick: { source: HUB } }, { pick: { source: HUB, machine: 'laptop' } }, { setting: { agent: 'claude', source: HUB, model: null } as SourceSetting }]) assert.deepEqual(whyOf(chat(over, place(), hub())), [undefined, undefined])
  assert.deepEqual(whyOf(chat({}, place(), hub())), [undefined, undefined])
})

test('a conversation on a computer whose sign-in the person turned off goes through the hub like a new chat, and waits as before without one', () => {
  const earlier = { ...belongsToA, source: null }
  assert.deepEqual(sourceOf(chat({ earlier }, place(off), hub())), [HUB, null])
  assert.deepEqual(sourceOf(chat({ earlier }, place(off), hub())), sourceOf(chat({}, place(off), hub())))
  assert.deepEqual(told(chat({ earlier }, place(off))), { source: CLAUDE, model: 'opus', machine: null, reason: 'continues', because: null, waits: { state: 'disconnected', computer: 'Laptop' } })
  assert.deepEqual(chat({ earlier }, place(off), onB(), hub()), chat({ earlier }, place(off), onB()))
})

const modelAt = (kind: AiKind, over: Partial<RuleAsk>) => { const found = decide(ask(kind, over), facts(address())); return 'model' in found && found.model }

test('a chat uses another model than the address’s own only when the person chose it', () => {
  assert.equal(modelAt('chat', { pick: { source: 'asrc_1/1', model: 'opus' } }), 'opus')
  const unnamed: SourceSetting = { agent: 'claude', source: 'asrc_1/1', model: null }
  assert.equal(modelAt('chat', { setting: unnamed, pick: { agent: 'claude', model: 'opus' } }), 'opus')
  assert.equal(modelAt('chat', { setting: unnamed, pick: { agent: 'claude', model: 'opus', usualModel: true } }), 'big-model')
})

test('a build on an address uses its own model, takes another one that is picked with the address, and is refused when only the model is chosen', () => {
  const asked = { source: 'asrc_1/1', model: 'opus' }
  assert.deepEqual([modelAt('build', { pick: { ...asked, usualModel: true } }), modelAt('build', { setting: { agent: 'claude', ...asked } })], ['big-model', 'big-model'])
  assert.equal(modelAt('build', { pick: asked }), 'opus')
  assert.deepEqual(told(decide(ask('build', { setting: { agent: 'claude', source: 'asrc_1/1', model: null }, pick: { agent: 'claude', model: 'opus' } }), facts(address()))), { refused: 'cannot_start', waits: { state: 'no_model', computer: 'Laptop', name: 'My gateway', model: 'Opus' } })
})

const TEST_REFUSED = { refused: 'only_its_own_account', waits: null }
const settingTo = (source: string): SourceSetting => ({ agent: 'claude', source, model: null })
const asTest = (over: Partial<RuleAsk>, given: RuleFacts) => decide(ask('test', { machine: 'laptop', ...over }), given)

test('a test runs with the account of the computer that built the attempt, and nothing else is taken for it by itself', () => {
  for (const [name, over, given] of [
    ['a pick of that account', { pick: { source: CLAUDE, machine: 'laptop' } }, facts(place(), place(onDesktop), hub())],
    ['a setting for that account, with a default computer elsewhere', {}, { ...facts(place(), place(onDesktop)), home: 'desktop' }],
    ['a setting for Codex, and a pick of Claude Code', { setting: { agent: 'codex', source: CODEX, model: null }, pick: { source: CLAUDE, machine: 'laptop' } }, facts(place(), codexOnDesktop)],
  ] as [string, Partial<RuleAsk>, RuleFacts][]) {
    const chosen = asTest(over, given)
    assert.deepEqual('source' in chosen && 'machine' in chosen && [chosen.source, chosen.machine, chosen.lender], [CLAUDE, 'laptop', null], name)
  }
})

test('a test is refused through a hub, with an address of the person’s own and with an account another computer lends', () => {
  const lending = without('desktop', facts(place({ ...onDesktop, shares: true })))
  for (const [name, over, given] of [
    ['a hub picked', { pick: { source: HUB, machine: 'laptop' } }, facts(place(), hub())],
    ['a hub in the settings', { setting: settingTo(HUB) }, facts(place(), hub())],
    ['a hub because there is no sign-in', { setting: untouched }, facts(hub())],
    ['another person’s hub picked', { pick: { source: MIRAS, machine: 'laptop' } }, facts(place(), miras())],
    ['another person’s hub in the settings', { setting: settingTo(MIRAS) }, facts(place(), miras())],
    ['another person’s hub and no sign-in', { setting: untouched }, facts(miras())],
    ['another person’s hub that doesn’t answer, and no sign-in', { setting: untouched }, facts(miras({ state: 'hub_off' }))],
    ['another person’s hub picked while it doesn’t answer', { pick: { source: MIRAS, machine: 'laptop' } }, facts(place(), miras({ state: 'hub_off' }))],
    ['another person’s hub in the settings that is gone', { setting: settingTo(MIRAS) }, facts(place())],
    ['only an own address, and no sign-in', { setting: untouched }, facts(address())],
    ['an own address picked', { pick: { source: 'asrc_1/1', machine: 'laptop' } }, facts(place(), address())],
    ['an own address in the settings', { setting: settingTo('asrc_1/1') }, facts(place(), address())],
    ['a lent account', { pick: { source: CLAUDE, machine: 'laptop' } }, lending],
  ] as [string, Partial<RuleAsk>, RuleFacts][]) assert.deepEqual(told(asTest(over, given) as Decision), TEST_REFUSED, name)
})

test('a test with Codex is refused, however it was asked for', () => {
  for (const pick of [{ source: CODEX, machine: 'desktop' }, { agent: 'codex' as const, machine: 'desktop' }]) assert.deepEqual(told(asTest({ machine: 'desktop', pick }, facts(place(), codexOnDesktop))), { refused: 'needs_claude', waits: null })
})

const goes = (given: RuleFacts, machine = 'desktop') => {
  const decision = decide(ask('build', { earlier: { source: CLAUDE, agent: 'claude', model: null, machine, code: 'studio' } }), given)
  return 'refused' in decision ? decision.refused : [decision.machine, decision.because]
}

test('the computer that has the code of the earlier build only decides between computers that are equal otherwise', () => {
  const studio = { own: 'agac_studio/1', machine: 'studio', machineName: 'Studio' }
  const all = (states: Partial<Record<'laptop' | 'desktop' | 'studio', SourcePlace['state']>> = {}): RuleFacts => ({
    ...facts(place({ state: states.laptop ?? 'ready' }), place({ ...onDesktop, state: states.desktop ?? 'ready' }), place({ ...studio, state: states.studio ?? 'ready' })),
    computers: [...computers, computer('studio', 'Studio')],
  })
  assert.deepEqual(goes(all()), ['desktop', 'holds_conversation'])
  assert.deepEqual(goes(all({ desktop: 'offline' })), ['laptop', 'your_default'])
  assert.deepEqual(goes({ ...all(), home: null }, 'gone'), ['studio', 'has_repository'])
  assert.deepEqual(goes({ ...all({ studio: 'offline' }), home: null }, 'gone'), ['laptop', 'has_repository'])
})

test('work that any computer may take gets only ready computers of the same person with the same account', () => {
  const theirs = place({ own: 'agac_theirs/1', machine: 'theirs', machineName: 'Theirs', owner: 'acct_other' })
  const asleep = place({ own: 'agac_studio/1', machine: 'studio', machineName: 'Studio', state: 'offline' })
  const elsewhere = place({ own: 'agac_loft/1', machine: 'loft', machineName: 'Loft', source: 'claude/mark/other' })
  const all = { ...facts(place(), place(onDesktop), theirs, asleep, elsewhere), computers: [...computers, computer('theirs', 'Theirs', { owner: 'acct_other' }), computer('studio', 'Studio'), computer('loft', 'Loft')] }
  const given = (over: Partial<RuleAsk>, at = all) => {
    const decision = decide(ask('chat', { pick: { source: CLAUDE }, spread: true, ...over }), at)
    assert.ok(!('refused' in decision))
    return decision.anyOf
  }
  assert.deepEqual(given({}), { first: 'laptop', all: ['laptop', 'desktop'] })
  assert.equal(given({}, { ...all, home: null })?.first, null)
  assert.equal(given({}, { ...all, home: 'theirs' })?.first, null)
  for (const over of [{ spread: false }, { pick: { source: CLAUDE, machine: 'laptop' } }, { repository: REPO }, { kind: 'message' }, { earlier: { source: CLAUDE, agent: 'claude', model: null, machine: 'laptop' } }, { earlier: { source: CLAUDE, agent: 'claude', model: null, machine: null } }] satisfies Partial<RuleAsk>[]) assert.equal(given(over), undefined, JSON.stringify(over))
})
