import { useMemo, useState } from 'react'
import type { Computer, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { Button, Callout, Dialog, toast } from '../../../design-system/index.ts'
import { isOwnChat } from '../../../lib/rights/rights.ts'
import { useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { isRefusal, refusalOf } from '../kit/refusal.ts'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { BuildWith, TargetNote } from '../target/BuildWith.tsx'
import { isDefaultModel, sentPick } from '../target/clicks.ts'
import { otherPlace } from '../target/target.ts'
import { useTarget, useTargetFacts } from '../target/useTarget.ts'
import { canCancel, isOnTheMove, moveSubject } from './move.ts'
import { cancelBuildMove } from './runApi.ts'
import { useSend } from './useSend.ts'

const MOVES: ReadonlySet<WorkAttempt['state']> = new Set(['queued', 'running', 'lost'])

type Build = { order: WorkOrder; attempt: WorkAttempt }

export function MoveBuild({ order, attempt }: Build) {
  const [open, setOpen] = useState(false)
  const many = useStore(s => (s.computers?.length ?? 0) > 1)
  const isMine = useStore(s => {
    const session = s.agentSessions.find(({ id }) => id === attempt.session)
    return !session || isOwnChat(session, s)
  })
  if (!many || !isMine || !MOVES.has(attempt.state) || isOnTheMove(attempt)) return null
  return (
    <>
      <Button onClick={() => setOpen(true)}>Move to another computer</Button>
      {open && <MoveDialog order={order} attempt={attempt} close={() => setOpen(false)} />}
    </>
  )
}

const HANDS_OVER_FROM = [0, 2, 256]

function handsOver({ runnerVersion }: Pick<Computer, 'runnerVersion'>): boolean {
  const have = /^(\d+)\.(\d+)\.(\d+)/.exec(runnerVersion ?? '')?.slice(1).map(Number) ?? []
  const at = HANDS_OVER_FROM.findIndex((part, i) => part !== have[i])
  return at < 0 || (have[at] ?? 0) > (HANDS_OVER_FROM[at] ?? 0)
}

const isApart = ({ target: { machine, accountMachine } }: WorkAttempt): boolean => accountMachine !== machine

function whatHappens(attempt: WorkAttempt, to: string, loses: boolean): string {
  const { state, n, target: { machineName: from, accountMachineName: there } } = attempt
  if (loses) return `Legan stops this build. Attempt ${n + 1} starts on ${to} without any changes left on ${there}.`
  if (state === 'queued') return `Nothing has started yet, so attempt ${n + 1} starts on ${to} at once.`
  if (state === 'lost') return `${from} is out of reach. When it’s back, it hands over the unfinished code, and attempt ${n + 1} goes on from it on ${to}. Only a result that attempt ${n} still reports isn’t used.`
  if (isApart(attempt)) return `Legan stops this build, brings what the agent has written back from ${there} to ${from}, and saves it. Then attempt ${n + 1} goes on from it on ${to}.`
  return `Legan stops this build on ${from} and saves what the agent has written. Then attempt ${n + 1} goes on from it on ${to}.`
}

function MoveDialog({ order, attempt, close }: Build & { close: () => void }) {
  const { machine: from, machineName: old } = attempt.target
  const facts = useTargetFacts(order.repository, attempt.session)
  const [chosen, setChosen] = useState<WorkOrder['target']>(null)
  const first = useMemo(() => otherPlace(facts, order.repository, attempt.target), [facts, order.repository, attempt.target])
  const target = useTarget({ ...order, id: `move:${order.id}`, target: chosen ?? first }, true, setChosen)
  const { choice: { machine, account, model }, state, ready } = target
  const { busy, send } = useSend(attempt.moving?.state)
  const [error, setError] = useState('')
  const to = state.computer?.computer.name ?? 'the other computer'
  const computers = useStore(s => s.computers)
  const defaults = useStore(s => s.computer?.models)
  const [warned, setWarned] = useState(false)
  const loses = warned || attempt.state !== 'queued' && isApart(attempt) && ![from, attempt.target.accountMachine].every(id => computers?.some(one => one.id === id && handsOver(one)))
  const same = machine === from && account === attempt.target.account && model === attempt.target.model
  const reason = same ? `This build is already on ${old}. Choose another computer, account or model.` : ready ? null : state.blocked?.says ?? 'Legan is checking that computer.'
  const move = () => {
    if (!machine || !account) return
    setError('')
    const source = state.account?.account.source
    send(moveSubject(attempt, { machine, account, model }), async requestId => {
      await factoryApi().moveAttempt(attempt.id, { requestId, machine, account, model, ...(source && { pick: sentPick(source, { machine, model }, target.clicked, !target.modelClicked && isDefaultModel(model, state.account?.account.agent, defaults)) }), ...(loses && { withoutCode: true }) })
      close()
    }, problem => {
      if (isRefusal(problem) && problem.code === 'code_stays') setWarned(true)
      else setError(refusalOf(problem))
    })
  }
  return (
    <Dialog title="Move to another computer" width={530} onClose={close} className="fac-at-move"
      footer={<><Button kind="ghost" onClick={close}>Not now</Button><ReasonButton kind="primary" loading={busy} reason={reason} onClick={move}>{loses ? `Move to ${to} without the files` : `Move to ${to}`}</ReasonButton></>}>
      <div className="dialog-body">
        <BuildWith target={target} />
        {!same && <TargetNote target={target} />}
        <p>{whatHappens(attempt, to, loses)}</p>
        {loses && <Callout size="sm" tone="pending" icon="alert" title="What the agent has written can be lost"><p>It works on {attempt.target.accountMachineName}, and its files come back to {old} only when it finishes, because Legan on one of the two computers is too old. To keep them, wait until the build is done.</p></Callout>}
        {attempt.state !== 'queued' && !loses && (
          <dl>
            <dt>Goes along</dt>
            <dd>Every file the build changed or added, your answers, and the work order as it is now.</dd>
            <dt>Stays on {old}</dt>
            <dd>What the agent remembers and its steps. Files that Git ignores, such as node_modules: the install command makes them again. Files whose names can hold a secret, such as an .env that the build made.</dd>
          </dl>
        )}
        <p>Checks on {to} use the variables that are set there.{(loses || attempt.state !== 'queued') && ' If the agent already sent or posted something, that stays done.'}</p>
        {error && <p className="fac-at-problem" role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}

export function MoveActs({ attempt }: { attempt: WorkAttempt }) {
  const { moving } = attempt
  const { busy, send } = useSend(moving?.state)
  const failed = (error: unknown) => void toast(refusalOf(error), { tone: 'error' })
  if (canCancel(attempt)) return <Button loading={busy} onClick={() => send(`move-cancel:${attempt.run}`, () => cancelBuildMove(attempt.run, moving?.id), failed)}>Cancel the move</Button>
  if (moving?.state !== 'starting') return null
  return <Button loading={busy} onClick={() => send(`move-fresh:${attempt.id}`, requestId => factoryApi().moveFresh(attempt.id, { requestId }), failed)}>{`Start fresh on ${moving.computer}`}</Button>
}
