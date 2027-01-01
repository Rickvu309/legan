import type { AgentId, Computer } from '../../../../shared/index.ts'
import { AGENTS } from '../../lib/agent/computer.ts'
import { slowEnd } from '../../lib/agent/slowEnd.ts'
import { useSubagentsHere } from '../../lib/subagents/subagents.ts'
import { CopyChip } from './computerList.tsx'

export function SlowEnd({ computer, id }: { computer: Computer; id: AgentId }) {
  const slow = slowEnd(computer, id, useSubagentsHere())
  if (!slow) return null
  return (
    <span className="pc-line pc-run">
      {AGENTS[id].label} {slow.version} on Linux needs {slow.seconds} seconds longer to end its work when it uses Legan’s tools. Version {slow.fixed} and newer don’t. On that computer, run:
      <span className="pc-run"><CopyChip text={AGENTS[id].update} /></span>
    </span>
  )
}
