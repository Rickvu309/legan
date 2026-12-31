import { Button, Inline } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { AccountLine } from '../AccountLine.tsx'
import { OutsidePlace, type useOutsideChoice } from '../outsideChoice.tsx'
import type { Touched } from '../pick.ts'
import { COMPUTER_LINK } from '../sessions.ts'
import type { useWorkTarget } from '../workTarget.ts'
import { placeFor, saidOnPage, type sendReason } from './sendReason.ts'

type BeforeSendingProps = ReturnType<typeof useOutsideChoice> & Pick<ReturnType<typeof useWorkTarget>, 'uses'> & {
  reason: ReturnType<typeof sendReason>
  busy: boolean
  files: readonly { state: string }[]
  standsIn: string | null
  selected: Touched | null
  onOutside: () => void
  onAgent: () => void
}

export function BeforeSending({ outside, listed, uses, reason, busy, files, standsIn, selected, onOutside, onAgent }: BeforeSendingProps) {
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
        {reason?.agents && <Button size="sm" onClick={onAgent}>Choose another agent</Button>}
      </Inline>}
      {selected && !outside && <OutsidePlace place={placeFor(listed.find(one => one.source === selected.source), listed)} />}
      <AccountLine uses={uses} className="as-hero-uses" />
    </>
  )
}
