import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Button, Callout, Dialog, openDialog, PropertyList, toast } from '../../../design-system/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, uid, useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { buildGate, CHECKING, useHold } from '../attempts/hold.ts'
import type { Pressed } from '../calls.ts'
import { byId } from '../kit/byId.ts'
import { listPath } from '../kit/kinds.ts'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { stageIs } from '../kit/stages.ts'
import { repositoryName } from '../kit/repository.ts'
import { editRecord, recordSaved } from '../kit/useEdits.ts'
import { reviewPath } from '../review/paths.ts'
import { BuildWith, TargetNote } from '../target/BuildWith.tsx'
import { AccessUnknown } from '../target/AccessUnknown.tsx'
import { useBuildAccess } from '../target/mayBuild.ts'
import { isDefaultModel, sentPick } from '../target/clicks.ts'
import { useTarget, type Target } from '../target/useTarget.ts'
import type { OrderRow } from '../work-orders/row.ts'
import { useOrderRows } from '../work-orders/rows.ts'
import { useOrdersView } from '../work-orders/view.ts'
import { inReview, reviewLimitOf, waitOf } from './line.ts'
import { buildWarning } from '../work-orders/waiting.ts'
import { sameFiles } from './sameFiles.ts'
import { useKept, useSending } from './useSending.ts'
import { lineWords, pressedWords, sentence, startWords, whoCanStart } from './words.ts'
import './press.css'

type Choice = NonNullable<WorkOrder['target']>

export type PressProps = { project: string; orders: readonly string[]; now?: boolean; onPressed?: () => void }

export const openPress = (props: PressProps): void => openDialog(close => <PressDialog {...props} onClose={close} />)

const NONE: never[] = []
const MOST_LINES = 4
const STAYS_OPEN: ReadonlySet<string> = new Set(['choose_computer', 'choose_account', 'retry'])

const same = (a: Choice, b: { machine: string | null; account: string | null; model: string | null }): boolean => a.machine === b.machine && a.account === b.account && a.model === b.model

function sharedTarget(rows: readonly OrderRow[]): Choice | null {
  const [first, ...rest] = rows.flatMap(({ order }) => order.target ?? [])
  return first && rest.every(one => same(one, first)) ? first : null
}

function commonRepository(rows: readonly OrderRow[]): string | null {
  const counts = new Map<string, number>()
  for (const { order: { repository } } of rows) if (repository) counts.set(repository, (counts.get(repository) ?? 0) + 1)
  return [...counts].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

function Lines({ title, lines }: { title: string; lines: readonly string[] }) {
  if (!lines.length) return null
  return (
    <section className="press-part" aria-label={title}>
      <h3>{title}</h3>
      <ul>{lines.map(line => <li key={line}>{line}</li>)}</ul>
    </section>
  )
}

const shortened = (lines: readonly string[]): string[] => lines.length > MOST_LINES + 1 ? [...lines.slice(0, MOST_LINES), `${lines.length - MOST_LINES} more wait for others too.`] : [...lines]

const orders = (n: number): string => `${n} work ${n === 1 ? 'order' : 'orders'}`

export function PressDialog({ project, orders: ids, now = false, onPressed, onClose }: PressProps & { onClose: () => void }) {
  const { state, error, send, isOpen } = useSending('press')
  const { all, every, deliveries, limit } = useKept({
    all: useOrderRows(project),
    every: useStore(s => s.workOrders) ?? NONE,
    deliveries: useStore(s => s.workDeliveries) ?? NONE,
    limit: useStore(s => reviewLimitOf(s.projects.find(one => one.id === project))),
  }, state)
  const access = useBuildAccess()
  const rows = useMemo(() => ids.flatMap(id => all.find(row => row.id === id) ?? []), [ids, all])
  const ready = useMemo(() => whoCanStart(rows).can, [rows])
  const [id] = useState(() => uid('press'))
  const [shared] = useState(() => sharedTarget(ready))
  const [chosen, setChosen] = useState(shared)
  const repository = commonRepository(ready)
  const own = useTarget({ id, key: '', project, repository, target: chosen, latestAttempt: now ? rows[0]?.order.latestAttempt ?? null : null }, true, setChosen)
  const act: Target['act'] = (does, ...where) => {
    if (!STAYS_OPEN.has(does)) onClose()
    own.act(does, ...where)
  }
  const target = { ...own, act }
  const { choice, clicked, modelClicked, state: { computer, account, blocked } } = target
  const has = computer?.computer.repos
  const computerName = computer?.computer.name
  const split = useKept(useMemo(() => whoCanStart(rows, other => other === repository || !has || has.some(one => one.key === other) ? null : `${computerName} doesn’t have ${repositoryName(other)} added`), [rows, repository, has, computerName]), state)
  const known = useMemo(() => byId(every), [every])
  const waits = split.can.flatMap(({ key, order }) => {
    const why = waitOf(order, known, deliveries)
    return why ? [{ key, why, words: sentence(lineWords(why, known)) }] : []
  })
  const count = inReview(every, project)
  const coming = every.filter(one => one.project === project && stageIs(one.stage, 'beingBuilt')).length
  const [asks, setAsks] = useState('')
  const [refused, setRefused] = useState<Pressed['refused']>([])
  const first = useRef<HTMLButtonElement>(null)
  const { set } = useOrdersView(project)

  const n = split.can.length
  const [only] = split.can
  const busy = state !== 'idle'

  const done = (pressed: Pick<Pressed, 'started' | 'waiting' | 'refused'>, target: Choice) => {
    const untold = pressed.waiting.filter(one => !getState().workOrders?.find(order => order.id === one)?.target)
    for (const one of chosen === shared ? untold : [...pressed.started, ...pressed.waiting]) editRecord('workOrders', one, { target })
    const words = pressedWords(pressed.started.length, pressed.waiting.length)
    if (words) toast(words)
    if (pressed.started.length || pressed.waiting.length) onPressed?.()
    if (!pressed.refused.length) return onClose()
    if (!isOpen()) return void toast(`${pressed.refused.length} didn’t start`, { tone: 'error' })
    setAsks('')
    setRefused(pressed.refused)
  }

  const press = (anyway?: true) => {
    const { machine, account: accountId, model } = choice
    if (!machine || !accountId || !account || !n) return
    const target = { machine, account: accountId, model }
    const pick = sentPick(account.account.source ?? accountId, target, clicked, !chosen || !modelClicked && isDefaultModel(model, account.account.agent, getState().computer?.models))
    const list = split.can.map(row => row.id)
    void send(async requestId => {
      if (!now) return factoryApi().press({ requestId, project, orders: list, pick, ...(anyway && { anyway }) })
      await factoryApi().startAttempt(list[0]!, { requestId, ...target, ...(account.account.source && { pick }), anyway: true })
      return { started: list, waiting: [], refused: [] }
    }, answer => done(answer, target), {
      save: () => Promise.all(list.map(one => recordSaved('workOrders', one))),
      refused: problem => {
        if (!(problem instanceof ApiError) || problem.code !== 'reviews_waiting') return false
        setAsks(problem.message)
        return true
      },
    })
  }

  const gate = buildGate(access, target)
  const cannot = gate.closed ?? (target.ready ? null : blocked?.says ?? CHECKING)
  const refuse = (text: string) => void toast(text, { tone: 'error' })
  const page = JSON.stringify([split.can.map(({ id, order }) => [id, order.attempts, order.repository]), choice.machine, choice.account, choice.model])
  const { held, press: wait } = useHold(page, gate, () => {
    if (cannot) refuse(cannot)
    else press()
  }, refuse)

  const review = () => {
    onClose()
    const waiting = (getState().workOrders ?? NONE).filter(one => one.project === project && one.stage === 'review' && !one.archivedAt)
    if (waiting.length === 1) return navigate(reviewPath(waiting[0]!.key))
    set({ filters: [{ field: 'stage', values: ['review'] }], closed: [] })
    navigate(listPath('workOrder', project))
  }

  const said = <>{state === 'lost' && <p role="status" className="press-note">No answer from Legan yet. It’s asked again by itself, and nothing is built twice.</p>}{error && <p role="alert" className="press-error">{error}</p>}</>

  if (refused.length) return (
    <Dialog key="refused" title={`${orders(refused.length)} didn’t start`} width={480} onClose={onClose} className="press" footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <div className="dialog-body"><Lines title="Why" lines={refused.map(one => `${known.get(one.order)?.key ?? 'Deleted'}: ${one.text}`)} /></div>
    </Dialog>
  )

  if (asks && n) {
    const [, title = asks, body = ''] = /^(.+?)\.\s+(.+)$/s.exec(asks) ?? []
    return (
      <Dialog key="asks" title={title} width={440} onClose={onClose} className="press" footer={<>
        <Button loading={busy} onClick={() => press(true)}>Build anyway</Button>
        <Button kind="primary" onClick={review}>Review them</Button>
      </>}>
        <div className="dialog-body"><p>{body}</p>{said}</div>
      </Dialog>
    )
  }

  if (!n) return (
    <Dialog title={rows.length === 1 ? `${rows[0]!.key} can’t start` : 'None of these can start'} width={480} onClose={onClose} className="press" footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <div className="dialog-body"><Lines title="Why" lines={split.why} /></div>
    </Dialog>
  )

  const others = ready.filter(({ order }) => order.target && !same(order.target, choice)).length
  const start = n - waits.length
  const reasons = now ? [
    ...waits.map(one => one.words),
    ...(count + coming >= limit ? [sentence(lineWords({ kind: 'reviews', count }, known))] : []),
    ...(only!.order.line?.why.kind === 'refused' ? [lineWords(only!.order.line.why, known)] : []),
  ] : []
  const label: ReactNode = now ? 'Build anyway' : `Build ${n}`
  return (
    <Dialog key="press" title={now ? `Build ${only!.key} now?` : `Build ${rows.length === n ? orders(n) : `${n} of ${orders(rows.length)}`}`} width={480} onClose={onClose} className="press" initialFocus={first} footer={<>
      <Button kind="ghost" onClick={onClose}>{state === 'lost' ? 'Close' : 'Cancel'}</Button>
      <ReasonButton ref={first} kind={access.mayBuild === false ? 'secondary' : 'primary'} loading={busy || held} reason={gate.waits ? null : cannot} onClick={() => {
        if (busy || held) return
        if (gate.waits) wait()
        else press()
      }}>{label}</ReasonButton>
    </>}>
      <div className="dialog-body">
        {now ? <Lines title="Why it waits" lines={reasons} /> : waits.length > 0 && <p>{startWords(start, waits.map(one => one.why))}</p>}
        {now && waits.length > 0 && <p className="press-note">{waits[0]!.why.kind === 'unseen' ? buildWarning() : buildWarning([])}</p>}
        {!now && <Lines title="In line" lines={shortened(waits.map(one => `${one.key}: ${one.words}`))} />}
        <Lines title={`${rows.length - n} can’t start`} lines={split.why} />
        {!now && <Hints rows={split.can} />}
        <PropertyList><BuildWith target={target} fixed={busy} /></PropertyList>
        {target.ready && others > 0 && <p className="press-note">{n === 1 ? 'This work order had another choice.' : `${others} of these had another choice.`} This build uses the one above.</p>}
        <AccessUnknown access={access} />
        <TargetNote target={target} />
        {said}
      </div>
    </Dialog>
  )
}

function Hints({ rows }: { rows: readonly OrderRow[] }) {
  const hints = useMemo(() => sameFiles(rows.map(row => row.order)), [rows])
  if (!hints.length) return null
  const more = hints.length - MOST_LINES
  return (
    <Callout tone="pending" size="sm" icon="alert" title={hints.length === 1 ? 'Two or more name the same file' : 'Some name the same files'}>
      {hints.slice(0, MOST_LINES).map(hint => <p key={hint}>{hint}</p>)}
      {more > 0 && <p>{more} more like this.</p>}
    </Callout>
  )
}
