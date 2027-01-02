import type { AgentId } from '../../../../../shared/index.ts'
import { Button, Inline } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { AccountLine } from '../AccountLine.tsx'
import { OrderWays, useWaitsForYes } from '../OrderWays.tsx'
import { OutsidePlace, type useOutsideChoice } from '../outsideChoice.tsx'
import type { Touched } from '../pick.ts'
import { COMPUTER_LINK } from '../sessions.ts'
import type { useWorkTarget } from '../workTarget.ts'
import { placeFor, saidOnPage, type sendReason } from './sendReason.ts'

type BeforeSendingProps = ReturnType<typeof useOutsideChoice> & Pick<ReturnType<typeof useWorkTarget>, 'uses' | 'waiting'> & {
  reason: ReturnType<typeof sendReason>
  busy: boolean
  files: readonly { state: string }[]
  standsIn: string | null
  agent: AgentId
  selected: Touched | null
  onOutside: () => void
  onAccount: (pick: Touched & { source: string }) => void
  onAgent: () => void
}

export function BeforeSending({ outside, listed, uses, waiting, reason, busy, files, standsIn, agent, selected, onOutside, onAccount, onAgent }: BeforeSendingProps) {
  const asksYes = useWaitsForYes(waiting && !busy ? { cause: waiting.cause, agent, source: selected?.source } : null)
  const said = outside ? null : saidOnPage(reason, { busy, files })
  return (
    <>
      {outside && <Inline wrap padding={2}>
        <span>{outside.help ?? reason?.text}</span>
        {outside.account ? <Button kind="primary" size="sm" onClick={onOutside}>{outside.chooseLabel}</Button> : <a href={hrefTo(COMPUTER_LINK)}>{outside.label}</a>}
        <OutsidePlace place={outside.place} />
      </Inline>}
      {standsIn && <Inline wrap padding={2}><span role="status">{standsIn}</span></Inline>}
      {said && <Inline wrap padding={2}>
        <span>{said}</span>
        <OrderWays agent={asksYes} onChoose={onAccount} />
        {reason?.agents && <Button size="sm" onClick={onAgent}>Choose another agent</Button>}
      </Inline>}
      {selected && !outside && <OutsidePlace place={placeFor(listed.find(one => one.source === selected.source), listed)} />}
      <AccountLine uses={uses} className="as-hero-uses" />
    </>
  )
}
