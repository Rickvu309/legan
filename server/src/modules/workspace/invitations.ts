import { newId, type Clock, type Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { membershipWrite } from './changeRights.ts'
import type { Mutation, Reader, WorkspaceHandle } from './index.ts'
import { PEOPLE_COLLECTION } from './members.ts'
import { lockAccount } from './mutate.ts'
import { readLastData } from './read.ts'

export function connectInvitations(identity: IdentityHandle, records: WorkspaceHandle, clock: Clock) {
  async function write(tx: Tx, reader: Reader, change: Pick<Mutation, 'op' | 'data'>) {
    const mutation: Mutation = {
      mutationId: 'workspace:member:' + newId('mut', clock.now().getTime()),
      collection: PEOPLE_COLLECTION, id: records.storedPerson(reader), ...change,
    }
    const [result] = await records.mutate(reader.workspace, 'server:workspace', [mutation], { tx })
    if (result?.status !== 'applied') throw new Error('The membership change could not be written to the workspace.')
  }

  const effects: Parameters<IdentityHandle['memberships']>[0] = {
    lockWorkspace: lockAccount,
    membershipWrite,
    async joined(tx, reader, role, name) {
      if (!name) throw new Error('Joining a workspace requires a name.')
      const id = records.storedPerson(reader)
      const last = (await readLastData(tx, reader.workspace, PEOPLE_COLLECTION, [id])).get(id)
      const words = name.split(' ')
      const initials = words.slice(0, 2).map(word => [...word][0]).join('').toUpperCase()
      const data = {
        id, name, first: words[0], initials, role, teams: [], online: false, lastSeen: '', localTime: '',
        title: last?.['title'] ?? '', color: last?.['color'] ?? '#647572',
        ...(typeof last?.['username'] === 'string' && !last['username'].includes('@') && { username: last['username'] }),
      }
      await write(tx, reader, { op: 'put', data })
    },
    roleChanged: (tx, reader, role) => write(tx, reader, { op: 'patch', data: { role } }),
    leaving: (tx, reader) => write(tx, reader, { op: 'delete' }),
    wake: records.wakeReaders,
  }
  identity.invitations(effects, async (tx, reader) => {
    const profile = await records.get(reader.workspace, PEOPLE_COLLECTION, records.storedPerson(reader), { tx })
    return profile?.data?.name ?? null
  })
  identity.memberships(effects)
}
