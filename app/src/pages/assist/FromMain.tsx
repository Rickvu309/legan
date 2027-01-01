import { Fragment } from 'react'
import type { AgentSession } from '../../../../shared/index.ts'
import { hrefTo } from '../../lib/router.ts'
import { useSubagentsHere } from '../../lib/subagents/subagents.ts'
import { mainWaits } from './mainWaits.ts'
import { useChatName } from './WrittenBy.tsx'

export function FromMain({ session }: { session: Pick<AgentSession, 'runs' | 'fromMain' | 'parent'> }) {
  const isHere = useSubagentsHere()
  const main = session.parent ?? undefined
  const isOpen = useChatName(main) !== null
  const lines = isHere ? mainWaits(session) : []
  if (!lines.length) return null
  return (
    <p className="ses-note">
      {lines.map(({ before, after }, i) => (
        <Fragment key={after}>
          {i > 0 && ' '}{before}{isOpen && main ? <a className="ses-written-link" href={hrefTo('/work/' + main)}>its main chat</a> : 'its main chat'}{after}
        </Fragment>
      ))}
    </p>
  )
}
