import type {
  Blueprint, PullOptions, CheckTry, Criterion, CriterionVerdict, DecideAsk, DecideResult, Feedback, FeedbackCheck, FeedbackComment, FeedbackPick, FeedbackRead, FeedbackTheme, GuidanceNote, IssueRead, Requirement, SourceAnswer, SourcePick, SpecProposal, SpecRevisionContent, SpecRestored, SpecVersionContent, SpecVersionPage, TestCase, TestResult, TestRun, WorkAttempt, WorkAttemptContent, WorkDelivery, WorkOrder, WorkReview, WorkTargets,
} from '../../../../shared/index.ts'
import type { Choice } from './target/target.ts'
import { ApiError, type api } from '../../lib/remote/index.ts'

type Request = ReturnType<typeof api>['request']

type WithRequestId = { requestId: string; [field: string]: unknown }

export type FeedbackWork = WithRequestId & { project: string; from: { kind: 'feedback' | 'theme'; id: string }; make: 'requirement' | 'workOrder'; title: string }

type ReadOptions = { signal?: AbortSignal | undefined }

export type RestorePlace = { version: number; versionMark: string } | { revision: number }

export type RestoreInput = { requestId: string; mark: string } & RestorePlace

export const VERSION_CHANGED = 'This version changed since you opened it. Read it again, then restore.'

export type ReviewRequest = WithRequestId & {
  github?: FeedbackPick
  pictures?: string[]
  after: string | null
  decision: WorkReview['decision']
  acceptUnproved: boolean
  changesShown: boolean
  checkedAt?: string | null
  note: string
  criteria: CriterionVerdict[]
  change?: Pick<SpecProposal, 'kind' | 'of' | 'title' | 'body' | 'criteria' | 'why'>
  lesson?: string
}

function kept<T extends WithRequestId>(input: T): T {
  if (!input.requestId) throw new TypeError('Make a requestId with newRequestId() once per user action and pass the same one on a retry.')
  return input
}

const at = (value: string | number): string => encodeURIComponent(String(value))

export type Pressed = { id: string; started: string[]; waiting: string[]; refused: { order: string; reason: string; text: string }[] }

export type PressAsk = { project: string; orders: string[]; pick: SourcePick; anyway?: true }

export type StoppedAll = { stopped: string[]; removed: string[] }

export type Access = { enabled: boolean; mayUse?: boolean; mayEnable?: boolean; mayBuild?: boolean; mayTest?: boolean }

export const createCalls = (request: Request) => ({
  access: () => request<Access>('GET', '/factory'),
  createRequirement: async (input: WithRequestId) => (await request<{ requirement: Requirement }>('POST', '/factory/requirements', { json: kept(input) })).requirement,
  createBlueprint: async (input: WithRequestId) => (await request<{ blueprint: Blueprint }>('POST', '/factory/blueprints', { json: kept(input) })).blueprint,
  approveBlueprint: async (id: string, input: WithRequestId) => (await request<{ blueprint: Blueprint }>('POST', `/factory/blueprints/${at(id)}/approve`, { json: kept(input) })).blueprint,
  revision: async (id: string, n: number, options?: ReadOptions) => (await request<{ revision: SpecRevisionContent }>('GET', `/factory/revisions/${at(id)}/${at(n)}`, options)).revision,
  versions: (id: string, { before, signal }: ReadOptions & { before?: number | undefined } = {}) =>
    request<SpecVersionPage>('GET', `/factory/versions/${at(id)}${before === undefined ? '' : `?before=${at(before)}`}`, { signal }),
  version: async (id: string, n: number, options?: ReadOptions) => (await request<{ version: SpecVersionContent }>('GET', `/factory/versions/${at(id)}/${at(n)}`, options)).version,
  restoreSpec: async (id: string, input: RestoreInput) => (await request<{ restored: SpecRestored }>('POST', `/factory/specs/${at(id)}/restore`, { json: kept(input) })).restored,
  readIssue: async (repository: string, query: string, signal: AbortSignal) => {
    const { id } = await request<{ id: string }>('POST', '/factory/github-issues', { json: { repository, query }, keepalive: true })
    const deadline = AbortSignal.timeout(60_000)
    const watching = AbortSignal.any([signal, deadline])
    const stop = () => void request('POST', `/runs/${at(id)}/stop`, { keepalive: true }).catch(() => {})
    if (watching.aborted) stop()
    else watching.addEventListener('abort', stop, { once: true })
    try {
      while (true) {
        watching.throwIfAborted()
        await new Promise(resolve => setTimeout(resolve, 1000))
        watching.throwIfAborted()
        const { result } = await request<{ result: IssueRead | null }>('GET', `/factory/github-issues/${at(id)}`, { signal: watching })
        if (result) return { id, result }
      }
    } catch (error) {
      if (!watching.aborted) stop()
      if (deadline.aborted) throw new Error('The computer hasn’t answered. Check that it’s online and try again.', { cause: error })
      throw error
    } finally {
      watching.removeEventListener('abort', stop)
    }
  },
  createWorkOrder: async (input: WithRequestId) => {
    const { workOrder } = await request<{ workOrder: WorkOrder }>('POST', '/factory/work-orders', { json: kept(input) })
    if (input['issueRun'] && !workOrder.githubIssue) throw new ApiError({ code: 'issue_missing', status: 409, message: `${workOrder.key} was created without the GitHub issue. Update the Legan server before trying again.` })
    return workOrder
  },
  changeWorkOrder: async (id: string, change: 'ready' | 'draft' | 'cancel' | 'reopen', input: WithRequestId) => (await request<{ workOrder: WorkOrder }>('POST', `/factory/work-orders/${at(id)}/${change}`, { json: kept(input) })).workOrder,
  moveWorkOrder: async (id: string, input: WithRequestId & { revision: number, blueprint?: string, criteria?: Criterion[] }) => (await request<{ workOrder: WorkOrder }>('POST', `/factory/work-orders/${at(id)}/pins`, { json: kept(input) })).workOrder,
  linkWorkOrder: async (id: string, input: WithRequestId & { parent?: string | null, blockedBy?: readonly string[] }) => (await request<{ workOrder: WorkOrder }>('POST', `/factory/work-orders/${at(id)}/links`, { json: kept(input) })).workOrder,
  createTestCase: async (input: WithRequestId) => (await request<{ testCase: TestCase }>('POST', '/factory/test-cases', { json: kept(input) })).testCase,
  createTestRun: async (input: WithRequestId) => (await request<{ testRun: TestRun }>('POST', '/factory/test-runs', { json: kept(input) })).testRun,
  agentRun: async (id: string, input: { requestId: string; act: 'start' | 'stop' }) => (await request<{ testRun: TestRun }>('POST', `/factory/test-runs/${at(id)}/agent`, { json: kept(input) })).testRun,
  recordTestResult: async (result: TestResult) => (await request<{ testResult: TestResult }>('POST', '/factory/test-results', { json: result })).testResult,
  fixTestResult: async (id: string, input: WithRequestId & { repository?: string | null, workOrder?: string, steps?: boolean }) => request<{ workOrder: WorkOrder; testResult: TestResult }>('POST', `/factory/test-results/${at(id)}/fix`, { json: kept(input) }),
  createFeedback: async (input: WithRequestId) => (await request<{ feedback: Feedback }>('POST', '/factory/feedback', { json: kept(input) })).feedback,
  addManyFeedback: async (input: WithRequestId) => (await request<{ feedback: { id: string; key: string }[] }>('POST', '/factory/feedback/many', { json: kept(input) })).feedback,
  workFromFeedback: async (input: FeedbackWork) => {
    const made = await request<{ requirement?: Requirement; workOrder?: WorkOrder }>('POST', '/factory/feedback/work', { json: kept(input) })
    return (made.requirement ?? made.workOrder)!
  },
  createTheme: async (input: WithRequestId) => (await request<{ theme: FeedbackTheme }>('POST', '/factory/themes', { json: kept(input) })).theme,
  readGithub: async (id: string, input: WithRequestId) => (await request<{ run: string }>('POST', `/factory/attempts/${at(id)}/github`, { json: kept(input) })).run,
  stopGithub: async (run: string) => { await request('POST', `/runs/${at(run)}/stop`) },
  githubRead: (id: string, run: string) => request<FeedbackRead>('GET', `/factory/attempts/${at(id)}/github/${at(run)}`),
  githubGiven: async (id: string) => (await request<{ items: (FeedbackComment | FeedbackCheck)[] }>('GET', `/factory/attempts/${at(id)}/github`)).items,
  reviewAttempt: async (id: string, input: ReviewRequest) => (await request<{ review: WorkReview }>('POST', `/factory/attempts/${at(id)}/review`, { json: kept(input) })).review,
  decideProposal: async (id: string, decision: 'accept' | 'dismiss', input: WithRequestId & { mark?: string }) => (await request<{ proposal: SpecProposal }>('POST', `/factory/proposals/${at(id)}/${decision}`, { json: kept(input) })).proposal,
  decideSuggestions: async (input: { requestId: string; decision: 'accept' | 'reject'; items: DecideAsk[] }) => (await request<{ results: DecideResult[] }>('POST', '/factory/suggestions/decide', { json: kept(input) })).results,
  undoSuggestions: async (input: { requestId: string; decision: string }): Promise<void> => { await request('POST', '/factory/suggestions/undo', { json: kept(input) }) },
  decideGuidance: async (id: string, decision: 'keep' | 'dismiss', input: WithRequestId) => (await request<{ note: GuidanceNote }>('POST', `/factory/guidance/${at(id)}/${decision}`, { json: kept(input) })).note,
  startAttempt: async (id: string, input: WithRequestId & { machine: string, account: string, model: string | null, pick?: SourcePick, answer?: string, anyway?: true, resolve?: true, from?: 'unfinished' | 'default_branch' }) => (await request<{ attempt: WorkAttempt }>('POST', `/factory/work-orders/${at(id)}/attempts`, { json: kept(input) })).attempt,
  moveAttempt: async (id: string, input: WithRequestId & { machine: string, account: string, model: string | null, pick?: SourcePick, withoutCode?: true }) => (await request<{ attempt: WorkAttempt }>('POST', `/factory/attempts/${at(id)}/move`, { json: kept(input) })).attempt,
  moveFresh: async (id: string, input: WithRequestId) => (await request<{ attempt: WorkAttempt }>('POST', `/factory/attempts/${at(id)}/move/fresh`, { json: kept(input) })).attempt,
  press: async (input: WithRequestId & PressAsk) => (await request<{ press: Pressed }>('POST', '/factory/presses', { json: kept(input) })).press,
  stopAll: (project: string, input: WithRequestId) => request<StoppedAll>('POST', `/factory/projects/${at(project)}/stop-all`, { json: kept(input) }),
  leaveLine: (id: string, input: WithRequestId) => request<{ workOrder: WorkOrder; left: boolean }>('POST', `/factory/work-orders/${at(id)}/leave-line`, { json: kept(input) }),
  goOn: async (hold: string, input: WithRequestId) => { await request('POST', `/factory/holds/${at(hold)}/go-on`, { json: kept(input) }) },
  attempt: async (id: string, options?: ReadOptions) => (await request<{ attempt: WorkAttemptContent }>('GET', `/factory/attempts/${at(id)}`, options)).attempt,
  pullRequestText: async (attemptId: string, options?: ReadOptions) => (await request<{ pullRequest: { title: string; body: string; branch: string; head: string; redacted: boolean; checkedAt?: string | null } }>('GET', `/factory/attempts/${at(attemptId)}/pull-request`, options)).pullRequest,
  deliverAttempt: async (attemptId: string, input: WithRequestId & { options?: PullOptions }) => (await request<{ delivery: WorkDelivery }>('POST', `/factory/attempts/${at(attemptId)}/deliver`, { json: kept(input) })).delivery,
  lookDelivery: (deliveryId: string) => request<{ checkedAt: string | null; looking: boolean }>('POST', `/factory/deliveries/${at(deliveryId)}/look`, { json: {} }),
  refreshDelivery: async (deliveryId: string, input: WithRequestId) => (await request<{ run: string }>('POST', `/factory/deliveries/${at(deliveryId)}/refresh`, { json: kept(input) })).run,
  usualTarget: async (repository: string | null, sessionId: string | null = null): Promise<Choice | null> => {
    const { chosen, refused } = await request<SourceAnswer>('POST', '/runs/resolve', { json: { kind: 'build', repository, sessionId } })
    const at = chosen ?? refused
    return at && { machine: at.machine, account: refused?.reason === 'agent_not_chosen' ? null : at.account, model: chosen?.model ?? null, ...(chosen?.hubBecause && { hubBecause: chosen.hubBecause }) }
  },
  tryChecks: async (input: WithRequestId & { machine: string; repository: string }) => (await request<{ tried: CheckTry }>('POST', '/factory/checks', { json: kept(input) })).tried,
  checkAttempt: async (id: string, input: WithRequestId & { install: string | null }) => (await request<{ attempt: WorkAttempt }>('POST', `/factory/attempts/${at(id)}/checks`, { json: kept(input) })).attempt,
  targets: (repository: string | null, options?: ReadOptions) => request<WorkTargets>('GET', `/machines/targets${repository ? `?repository=${encodeURIComponent(repository)}` : ''}`, options),
})
