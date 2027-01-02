import { ToolRefused, type Tx } from '../../platform/index.ts'
import type { FactoryHandle } from '../factory/index.ts'
import type { Grant } from '../grants/index.ts'
import { isOffered, MISSING, namedWith, namesNothing, readScope, requireRepository } from './scope.ts'
import type { Parts } from './types.ts'

type Building = Pick<Parts, 'records' | 'runs' | 'grants'> & { platform: { db: Pick<Parts['platform']['db'], 'tx'> } }

const BUILDS = { app: 'factory', level: 'act' } as const

export function actingFor(parts: Building): Parameters<FactoryHandle['builds']['connections']>[0] {
  const { platform: { db }, grants } = parts
  return async (who, _order, work) => {
    if (!grants.isOpenIn(who.workspace)) return work('switched_off')
    const isOwn = (grant: Grant | null): grant is Grant => grant?.workspace === who.workspace && grant.person === who.person
    const id = who.agent.id as Grant['id']
    const now = await db.tx(tx => grants.look(tx, id))
    if (!isOwn(now)) return work(null)
    const held = async (tx: Tx): Promise<Grant> => {
      const grant = await grants.hold(tx, id)
      if (!isOwn(grant) || !isOffered(BUILDS, grant)) throw new ToolRefused(MISSING)
      return grant
    }
    return work({
      ...who,
      agent: { id, name: now.agent },
      async still(tx, about = {}) {
        const grant = await held(tx)
        const named = namedWith({}, about)
        if (!namesNothing(named) && !(await readScope(parts, tx, grant).keep([named], one => one)).length) throw new ToolRefused(MISSING)
      },
      async mayBuild(tx, { repository }) {
        requireRepository({ ...await held(tx), repositories: 'all' }, repository)
      },
    })
  }
}
