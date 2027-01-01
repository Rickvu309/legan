import { z } from 'zod'
import { HttpError, newId, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import type { AgentCheck, TestCase, TestResult, TestStatus, TestedText } from '../../../../shared/index.ts'
import type { Mutation, Policy, Reader, WorkspaceHandle } from '../workspace/index.ts'
import { alsoOf } from './caseLinks.ts'
import { longText, recordId } from './content.ts'
import { changedSince, headsOf, inOrder, notUndone, standingOf, type Standing } from './standing.ts'
import { notFound, ORIGIN, type FactoryStore } from './store.ts'

type Taken = Awaited<ReturnType<NonNullable<Policy['takes']>>>
type Applied = Extract<Taken, { status: 'applied' }>

const steps = z.array(z.object({ id: recordId, action: longText, expected: longText })).max(200)
const file = z.object({ fileId: z.string().min(1).max(200), name: z.string().max(1000), size: z.number().nonnegative() })

export const sentResult = z.object({
  id: recordId,
  run: recordId,
  case: recordId,
  status: z.enum(['untested', 'passed', 'failed', 'blocked', 'skipped']),
  step: recordId.nullish(),
  note: longText.default(''),
  files: z.array(file).max(50).default([]),
  tested: z.object({ title: z.string().max(1000), preconditions: longText, steps, criterion: longText.nullish(), also: longText.nullish() }),
  after: z.array(recordId).max(200).default([]),
  undoes: recordId.optional(),
  confirms: recordId.optional(),
  recordedAt: z.iso.datetime(),
}).refine(one => !one.undoes || one.status === 'untested', 'Only an untested result takes another one back.').refine(one => !one.confirms || one.status === 'passed', 'Only a pass confirms another one.')

export type SentResult = z.infer<typeof sentResult>

export type AgentRan = { id: string; run: string; case: string; tested: TestedText; check: AgentCheck; blocked: string | null }

export type Results = {
  textOf(tx: Tx, accountId: AccountId, testCase: TestCase): Promise<TestedText>
  latestIn(tx: Tx, accountId: AccountId, run: string, testCases?: readonly string[]): Promise<ReadonlyMap<string, TestResult>>
  addFromAgent(tx: Tx, accountId: AccountId, items: readonly AgentRan[]): Promise<Array<TestResult | null>>
  add(tx: Tx, accountId: AccountId, person: AccountId, input: SentResult): Promise<TestResult>
  isUndone(tx: Tx, accountId: AccountId, id: string): Promise<boolean>
  take(tx: Tx, accountId: AccountId, mutation: Mutation, reader: Reader): Promise<Taken>
}

function outcomeOf({ check: { command, exitCode, log }, blocked }: AgentRan): { status: TestStatus; note: string } {
  const why = blocked ?? (!command.trim() ? 'The agent named no command.' : exitCode === null ? 'The command didn’t end.' : !log ? 'What the command printed wasn’t saved.' : null)
  if (why) return { status: 'blocked', note: why }
  return { status: exitCode === 0 ? 'passed' : 'failed', note: '' }
}

const refused = (reason: Extract<Taken, { status: 'refused' }>['reason']): Taken => ({ status: 'refused', reason })

const standingIn = (all: TestResult[], run: string): Standing<TestResult> => standingOf(notUndone(inOrder(all)).filter(one => one.run === run))

export function createResults({ platform, records, store }: { platform: Pick<Platform, 'clock'>; records: WorkspaceHandle; store: FactoryStore }): Results {
  const read = async (tx: Tx, accountId: AccountId, id: string): Promise<TestResult | null> => {
    const found = await records.get(accountId, 'testResults', id, { tx })
    return found?.data ? { ...found.data, id } : null
  }

  const undone = new WeakMap<Tx, Map<AccountId, Promise<Set<string>>>>()

  const undoneIn = (tx: Tx, accountId: AccountId): Promise<Set<string>> => {
    const accounts = undone.get(tx) ?? new Map<AccountId, Promise<Set<string>>>()
    undone.set(tx, accounts)
    const ids = accounts.get(accountId) ?? records.list(accountId, 'testResults', { tx, fields: ['undoes'] }).then(all => new Set(all.flatMap(one => one.data?.undoes ?? [])))
    accounts.set(accountId, ids)
    return ids
  }

  const insert = async (tx: Tx, accountId: AccountId, result: TestResult): Promise<Applied> => {
    const [made] = await records.mutate(accountId, ORIGIN, [{ mutationId: `factory:${newId('req', platform.clock.now().getTime())}`, collection: 'testResults', id: result.id, op: 'put', data: result }], { tx })
    if (made?.status === 'refused' && made.reason === 'too_large') throw new HttpError(413, 'too_large', 'This is too large to save. Write less.')
    if (made?.status !== 'applied') throw new Error(`The factory could not write a test result: ${made?.status ?? 'no result'}`)
    if (result.undoes) (await undoneIn(tx, accountId)).add(result.undoes)
    return { status: 'applied', seq: made.seq, record: made.record }
  }

  const isUndone: Results['isUndone'] = async (tx, accountId, id) => (await undoneIn(tx, accountId)).has(id)

  const wordsOf = async (tx: Tx, accountId: AccountId, { requirement, criterion, project }: Pick<TestCase, 'requirement' | 'criterion'> & { project?: string }): Promise<string | null> => {
    const found = requirement ? await store.read(accountId, 'requirements', requirement, tx) : null
    return found && (!project || found.data.project === project) ? found.data.criteria?.find(one => one.id === criterion)?.text ?? null : null
  }

  const criteriaOf = async (tx: Tx, accountId: AccountId, testCase: TestCase): Promise<{ first: string | null; second?: string | null }> => {
    const second = alsoOf(testCase)
    return { first: await wordsOf(tx, accountId, testCase), ...(second && { second: await wordsOf(tx, accountId, { ...second, project: testCase.project }) }) }
  }

  const testedOf = async (tx: Tx, accountId: AccountId, testCase: TestCase, { criterion: shown, also: alsoShown, ...words }: SentResult['tested']): Promise<TestedText> => {
    const { first, second } = await criteriaOf(tx, accountId, testCase)
    return { ...words, ...(shown !== undefined && { criterion: shown === first ? first : null }), ...(second !== undefined && { also: alsoShown === second ? second : null }) }
  }

  const textOf: Results['textOf'] = async (tx, accountId, testCase) => {
    const { first, second } = await criteriaOf(tx, accountId, testCase)
    const { title, preconditions, steps: listed } = testCase
    return { title, preconditions, steps: listed, criterion: first, ...(second !== undefined && { also: second }) }
  }

  const latestIn: Results['latestIn'] = async (tx, accountId, run, testCases) => {
    const cases = testCases ?? (await store.read(accountId, 'testRuns', run, tx))?.data.cases ?? []
    if (!cases.length) return new Map()
    const all = (await records.list(accountId, 'testResults', { tx, testCases: cases })).flatMap(({ id, data, deleted }) => (data && !deleted ? [{ ...data, id }] : []))
    return new Map([...Map.groupBy(all, one => one.case)].flatMap(([of, list]) => {
      const { result, toConfirm } = standingIn(list, run)
      const latest = toConfirm && (!result || result.agent) ? toConfirm : result
      return latest ? [[of, latest] as const] : []
    }))
  }

  const history = async (tx: Tx, accountId: AccountId, testCases: readonly string[]): Promise<Map<string, TestResult[]>> => {
    const all = (await records.list(accountId, 'testResults', { tx, testCases })).flatMap(({ id, data, deleted }) => (data && !deleted ? [{ ...data, id }] : []))
    return Map.groupBy(all, one => one.case)
  }

  const confirmed = async (tx: Tx, accountId: AccountId, testCase: TestCase, { run, case: of, confirms }: SentResult): Promise<TestedText> => {
    const { toConfirm } = standingIn((await history(tx, accountId, [of])).get(of) ?? [], run)
    if (!toConfirm || toConfirm.id !== confirms) throw new HttpError(422, 'nothing_to_confirm', 'This pass can’t be confirmed any more. Look at the test case again.')
    const { first, second } = await criteriaOf(tx, accountId, testCase)
    const { criterion = null, also } = toConfirm.tested
    if (changedSince(toConfirm, testCase) || criterion !== first || also !== second) throw new HttpError(422, 'text_changed', 'The text changed after the agent ran this. Test it yourself.')
    return toConfirm.tested
  }

  const make = async (tx: Tx, accountId: AccountId, person: AccountId, input: SentResult): Promise<Applied> => {
    const run = await store.read(accountId, 'testRuns', input.run, tx)
    const testCase = await store.read(accountId, 'testCases', input.case, tx)
    const reader = { workspace: accountId, person }
    const isOpen = !!run && !!testCase && await records.mayUseFactory(tx, reader, [run.data.project, testCase.data.project]) && await records.mayLinkFiles(tx, reader, 'testResults', input.id, input)
    if (!isOpen && !await records.isAlone(tx, reader)) throw notFound()
    if (!run || !testCase || run.data.project !== testCase.data.project || !run.data.cases.includes(input.case)) throw new HttpError(422, 'case_not_in_run', 'This test case is not in that test run. Add it, then record the result again.')
    if (run.data.archivedAt) throw new HttpError(409, 'run_archived', `${run.data.key} is archived.`)
    if (run.data.completedAt) throw new HttpError(409, 'run_ended', `${run.data.key} has ended.`)
    if (input.undoes) {
      const before = await read(tx, accountId, input.undoes)
      if (!before || before.undoes || before.run !== input.run || before.case !== input.case || (await isUndone(tx, accountId, before.id))) throw new HttpError(422, 'nothing_to_undo', 'There is no such result to take back.')
    }
    const { step = null, tested, ...rest } = input
    const { undoes, confirms, ...more } = rest
    return insert(tx, accountId, {
      ...more, ...(undoes && { undoes }), ...(confirms && { confirms }), step, project: run.data.project,
      tested: confirms ? await confirmed(tx, accountId, testCase.data as TestCase, input) : await testedOf(tx, accountId, testCase.data as TestCase, tested),
      at: platform.clock.now().toISOString(), by: person,
    })
  }

  const tryMake = async (tx: Tx, { workspace: accountId, person }: Reader, input: SentResult): Promise<Taken> => {
    try {
      return await make(tx, accountId, person, input)
    } catch (error) {
      if (error instanceof HttpError) return refused(error.status === 404 ? 'not_found' : error.code === 'too_large' ? 'too_large' : 'server_owned')
      throw error
    }
  }

  return {
    textOf,
    latestIn,
    async add(tx, accountId, person, input) {
      await records.mutate(accountId, ORIGIN, [], { tx })
      const kept = await read(tx, accountId, input.id)
      if (!kept) return (await make(tx, accountId, person, input)).record.data as TestResult
      if (kept.by === person && kept.run === input.run && kept.case === input.case) return kept
      throw new HttpError(409, 'result_exists', 'Another result already uses this id. Record it again.')
    },
    async addFromAgent(tx, accountId, items) {
      if (!items.length) return []
      await records.mutate(accountId, ORIGIN, [], { tx })
      let prior: Map<string, TestResult[]> | undefined
      const add = async (ran: AgentRan): Promise<TestResult | null> => {
        const { id, tested, check } = ran
        const before = await read(tx, accountId, id)
        if (before) return before
        const run = await store.read(accountId, 'testRuns', ran.run, tx)
        const testCase = await store.read(accountId, 'testCases', ran.case, tx)
        if (!run || !testCase || !run.data.cases.includes(ran.case) || run.data.archivedAt || run.data.completedAt) return null
        prior ??= await history(tx, accountId, items.map(item => item.case))
        const all = prior.get(ran.case) ?? []
        const { result } = standingIn(all, ran.run)
        if (result && !result.agent) return null
        const at = platform.clock.now().toISOString()
        const made = await insert(tx, accountId, { id, project: run.data.project, run: ran.run, case: ran.case, ...outcomeOf(ran), step: null, files: [], tested, after: headsOf(all).map(one => one.id), agent: check, recordedAt: at, at, by: accountId })
        const saved = made.record.data as TestResult
        all.push(saved)
        prior.set(ran.case, all)
        return saved
      }
      const added = []
      for (const item of items) added.push(await add(item))
      return added
    },
    isUndone,
    async take(tx, accountId, m, reader) {
      const known = await read(tx, accountId, m.id)
      if (known && !await records.mayUseFactory(tx, reader, [known.project])) return refused('not_found')
      if (m.op === 'delete') {
        if (!known) return refused('not_found')
        if (await isUndone(tx, accountId, m.id)) return refused('deleted')
        const { run, case: of, tested: { criterion: _criterion, also: _also, ...tested } } = known
        const now = platform.clock.now()
        const undo = sentResult.safeParse({ id: newId('tsr', now.getTime()), run, case: of, status: 'untested', tested, after: [m.id], undoes: m.id, recordedAt: now.toISOString() })
        const taken = undo.success ? await tryMake(tx, reader, undo.data) : refused('server_owned')
        return taken.status === 'applied' ? refused('deleted') : taken
      }
      if (known || m.op !== 'put') return refused('server_owned')
      const input = sentResult.safeParse({ ...m.data, id: m.id })
      return input.success ? tryMake(tx, reader, input.data) : refused('invalid_mutation')
    },
  }
}
