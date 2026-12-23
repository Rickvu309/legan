import { useState, type ReactNode } from 'react'
import { Button, Icon } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import type { BlueprintState } from '../blueprints/state.ts'
import { SpecMark, StageMark, stageOf } from '../kit/marks.tsx'
import { recordPath } from '../kit/kinds.ts'
import type { Track } from './home.ts'

const SHOWN = 6

const blueprintWords = ({ state, blocked }: BlueprintState): string => state === 'approved' ? 'Approved' : blocked ? state === 'draft' ? 'Draft' : 'Edited' : 'Needs approval'

export function Tracks({ tracks }: { tracks: readonly Track[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? tracks : tracks.slice(0, SHOWN)
  return (
    <>
      <div className="fac-tracks" role="table" aria-label="From requirement to pull request">
        <div role="row" className="fac-track fac-track-head">
          {['Requirement', 'Blueprint', 'Work orders', 'Pull request'].map(name => <span key={name} role="columnheader">{name}</span>)}
        </div>
        {shown.map(one => <TrackRow key={one.requirement.id} track={one} />)}
      </div>
      {tracks.length > SHOWN && <Button kind="ghost" size="sm" className="fac-tracks-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${tracks.length}`}</Button>}
    </>
  )
}

function TrackRow({ track: { requirement, blueprint, orders, pull } }: { track: Track }) {
  const stage = orders && stageOf(orders.lead.stage, orders.latest)
  return (
    <div role="row" className="fac-track">
      <Cell to={recordPath('requirement', requirement.key)} about={requirement.key} first>{requirement.title || 'Untitled'}</Cell>
      <Cell to={blueprint && recordPath('blueprint', blueprint.record.key)} column="Blueprint" none="No blueprint yet" about={blueprint?.record.title}
        mark={blueprint && <SpecMark state={blueprint.state.state} />}>{blueprint && blueprintWords(blueprint.state)}</Cell>
      <Cell to={orders && recordPath('workOrder', orders.lead.key)} column="Work orders" none="No work orders yet" about={orders && (orders.all > 1 ? `${orders.lead.title}: ${stage!.words}` : orders.lead.title)}
        mark={orders && <StageMark stage={orders.lead.stage} latestAttempt={orders.latest} />}>{orders ? orders.all > 1 ? `${orders.delivered} of ${orders.all} delivered` : stage!.words : null}</Cell>
      <Cell to={pull?.request.url ?? null} out column="Pull request" none="No pull request yet" about={pull?.request.title}
        mark={pull && <Icon name="railReviews" />}>{pull ? `#${pull.request.number} ${pull.request.state}` : null}</Cell>
    </div>
  )
}

type CellProps = { to: string | null; about?: string | null | undefined; none?: string; mark?: ReactNode; column?: string; out?: boolean; first?: boolean; children: ReactNode }

function Cell({ to, about, none, mark, column, out = false, first = false, children }: CellProps) {
  return (
    <span role="cell" className={first ? 'fac-track-cell first' : 'fac-track-cell'} data-empty={to === null || undefined}>
      {to === null ? <><i className="fac-track-none" aria-hidden="true" /><span className="sr-only">{none}</span></> : (
        <a href={out ? to : hrefTo(to)} title={about ?? undefined} {...(out && { target: '_blank', rel: 'noreferrer' })}>
          {mark}{column && <span className="fac-track-column">{column}</span>}<span className="fac-track-text">{children}</span>{about && <span className="sr-only">, {about}</span>}
        </a>
      )}
    </span>
  )
}
