import type { MachinesHandle } from '../machines/index.ts'
import type { RunsHandle } from '../runs/index.ts'

type WorkGrants = Parameters<RunsHandle['workGrants']>[0]

export const createWorkGrants = ({ grants, code }: Pick<MachinesHandle, 'grants' | 'code'>): WorkGrants => ({
  issue: grants.issue,
  async code(tx, ask) {
    const answer = await code.issue(tx, ask)
    return 'code' in answer ? { grant: answer.code.grant } : answer
  },
  keeps: code.keeps,
  async end(tx, run) {
    await grants.end(tx, run)
    await code.end(tx, run)
  },
})
